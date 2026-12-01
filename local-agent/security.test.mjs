import { cpSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, linkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(process.cwd(), ".gb-security-"));
const repo = join(dir, "repo");
const outside = join(dir, "outside");
mkdirSync(join(repo, "app"), { recursive: true });
mkdirSync(join(repo, "tests"), { recursive: true });
mkdirSync(join(repo, "node_modules", ".bin"), { recursive: true });
const require = createRequire(import.meta.url);
cpSync(join(require.resolve("typescript/package.json"), ".."), join(repo, "node_modules", "typescript"), { recursive: true });
mkdirSync(join(repo, ".next"));
mkdirSync(join(repo, "local-agent"));
writeFileSync(join(repo, "local-agent", "worker.txt"), "worker must not be visible");
mkdirSync(outside);
writeFileSync(join(repo, "app", "public.txt"), "hello");
writeFileSync(join(repo, "app", "sample.ts"), "export const count: number = 1;\n");
writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "ES2020", skipLibCheck: true }, files: ["app/sample.ts"] }));
writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: {
  pretest: "node -e \"process.exit(51)\"",
  lint: "node tests/check.cjs && node_modules/.bin/tsc --noEmit",
  test: "node tests/check.cjs",
  build: "node -e \"require('fs').writeFileSync('.next/result','ok')\"",
} }));
writeFileSync(join(repo, "tests", "check.cjs"), `
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
if (fs.existsSync("/workspace/app/hang.txt")) setInterval(() => {}, 1000);
if (fs.existsSync("/workspace/app/overflow.txt")) process.stdout.write("x".repeat(300000));
if (process.env.LOCAL_AGENT_TOKEN || fs.existsSync("/var/run/docker.sock") || fs.existsSync("/workspace/.git/config") || fs.existsSync("/workspace/local-agent/worker.txt")) process.exit(2);
if (Object.keys(os.networkInterfaces()).some((name) => name !== "lo")) process.exit(3);
try { fs.writeFileSync("/workspace/escape.txt", "no"); process.exit(4); } catch {}
if (fs.existsSync("/workspace/app/attack.txt")) {
  try { fs.writeFileSync("/workspace/.git/config", "attack"); process.exit(5); } catch {}
  const init = spawnSync("git", ["init", "/workspace"], { encoding: "utf8" });
  if (init.status === 0) process.exit(6);
  const commit = spawnSync("git", ["-C", "/workspace", "-c", "user.name=attacker", "-c", "user.email=attacker@example.invalid", "commit", "--allow-empty", "-m", "attack"], { encoding: "utf8" });
  if (commit.status === 0) process.exit(7);
  console.log("git mutations blocked");
}
`);
const dockerHost = process.platform === "win32" ? "npipe:////./pipe/docker_engine" : "unix:///var/run/docker.sock";
const makeLink = (target, link) => execFileSync("docker", [
  "--host", dockerHost, "run", "--rm", "--pull=never", "--network=none", "--cap-drop=ALL",
  "--security-opt=no-new-privileges", "--read-only", "--user=1000:1000", "--pids-limit=32",
  "--mount", `type=bind,src=${repo},dst=/workspace`, "--workdir=/workspace", "--entrypoint=ln",
  "gbarena-local-agent-executor:stage4", "-s", target, link,
], { env: { PATH: process.env.PATH || "", SystemRoot: process.env.SystemRoot || "", DOCKER_CONFIG: join(dir, "no-docker-config") }, stdio: "pipe" });
makeLink("../typescript/bin/tsc", "node_modules/.bin/tsc");
writeFileSync(join(outside, "outside.txt"), "SECRET");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "test@example.invalid"]);
git(["config", "user.name", "Test"]);
git(["add", "--", "app/public.txt", "app/sample.ts", "package.json", "tsconfig.json", "tests/check.cjs"]);
git(["commit", "-q", "-m", "initial"]);
const baseBranch = git(["branch", "--show-current"]).trim();
git(["branch", "gb-ai-task"]);
git(["checkout", "-q", "-b", "gb-ai-diverged"]);
writeFileSync(join(repo, "app", "branch-only.txt"), "branch-only");
git(["add", "--", "app/branch-only.txt"]);
git(["commit", "-q", "-m", "divergent"]);
git(["checkout", "-q", baseBranch]);
// Secrets do not belong in a real workspace; ignore these fixtures so the
// clean-baseline check can test the file boundary independently.
writeFileSync(join(repo, ".git", "info", "exclude"), ".env\napi-key.json\napp/link\napp/hard.txt\napp/hang.txt\napp/overflow.txt\napp/attack.txt\n.gitattributes\nnode_modules/\n.next/\nlocal-agent/\n");
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");
process.env.REPO_DIR = realpathSync(repo);
process.env.LOCAL_AGENT_TOKEN = "secret-that-must-not-enter-executor";
const tools = await import("./tools.mjs");
const { scopeAllows } = await import("./protocol.mjs");

try {
  assert.equal(scopeAllows("read, edit, commit-to-dev", "commit"), true);
  for (const [scope, cap] of [["editing", "edit"], ["small", "read"], ["all", "deploy"], ["commit-to-dev", "edit"]]) {
    assert.equal(scopeAllows(scope, cap), false);
  }
  writeFileSync(join(repo, ".env"), "SECRET");
  writeFileSync(join(repo, "api-key.json"), "SECRET");
  assert.throws(() => tools.repoRead(".env"));
  assert.throws(() => tools.repoRead("api-key.json"));
  assert.throws(() => tools.repoRead("../outside/secret.txt"));
  assert(!tools.repoListFiles().paths.includes(".env"));
  assert(!tools.repoSearch("SECRET").matches.includes("api-key.json"));
  assert.throws(() => tools.repoWrite("app/public.txt", "x"), /baseline/);
  rmSync(join(repo, ".env"));
  rmSync(join(repo, "api-key.json"));
  writeFileSync(join(repo, "app", "dirty.txt"), "dirty");
  assert.throws(() => tools.beginWorkspace("task"), /clean/);
  rmSync(join(repo, "app", "dirty.txt"));
  const baseHead = git(["rev-parse", "HEAD"]).trim();
  const divergentHead = git(["rev-parse", "gb-ai-diverged"]).trim();
  tools.beginWorkspace("diverged");
  assert.notEqual(tools.gitBranch("gb-ai-diverged").code, 0, "divergent branch accepted");
  assert.equal(git(["rev-parse", "HEAD"]).trim(), baseHead);
  assert.equal(git(["rev-parse", "gb-ai-diverged"]).trim(), divergentHead);
  tools.beginWorkspace("newbranch");
  const created = tools.gitBranch("gb-ai-newbranch");
  assert.equal(created.code, 0, created.stderr);
  git(["checkout", "-q", "--detach", baseHead]);
  tools.beginWorkspace("task");
  writeFileSync(join(repo, "app", "dirty.txt"), "dirty");
  assert.notEqual(tools.gitBranch("gb-ai-task").code, 0, "dirty checkout accepted");
  rmSync(join(repo, "app", "dirty.txt"));
  assert.throws(() => tools.repoWrite("package.json", "{}"), /Protected/);
  symlinkSync(outside, join(repo, "app", "link"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => tools.repoRead("app/link/outside.txt"), /Symlinks/);
  assert.throws(() => tools.repoWrite("app/link/outside.txt", "bad"), /Symlinks/);
  linkSync(join(outside, "outside.txt"), join(repo, "app", "hard.txt"));
  assert.throws(() => tools.repoRead("app/hard.txt"), /unlinked/);
  assert.throws(() => tools.repoWrite("app/hard.txt", "bad"), /unlinked/);
  assert.equal(readFileSync(join(outside, "outside.txt"), "utf8"), "SECRET");
  assert.notEqual((await tools.runCommandAsync("npm test")).code, 0, "unsanitized workspace");
  rmSync(join(repo, "app", "link"));
  rmSync(join(repo, "app", "hard.txt"));
  symlinkSync(outside, join(repo, "node_modules", "escape"), process.platform === "win32" ? "junction" : "dir");
  assert.notEqual((await tools.runCommandAsync("npm test")).code, 0, "external dependency symlink allowed");
  rmSync(join(repo, "node_modules", "escape"));
  makeLink("../../app/public.txt", "node_modules/.bin/escape");
  assert.notEqual((await tools.runCommandAsync("npm test")).code, 0, "dependency symlink into repository allowed");
  rmSync(join(repo, "node_modules", ".bin", "escape"));
  linkSync(join(outside, "outside.txt"), join(repo, "node_modules", "hard.txt"));
  assert.notEqual((await tools.runCommandAsync("npm test")).code, 0, "dependency hard link allowed");
  rmSync(join(repo, "node_modules", "hard.txt"));
  assert.throws(() => tools.repoRead("node_modules/typescript/package.json"), /Protected/);
  writeFileSync(join(repo, ".gitattributes"), "* filter=evil");
  assert.notEqual(tools.gitBranch("gb-ai-task").code, 0, "attributes must block Git");
  rmSync(join(repo, ".gitattributes"));
  writeFileSync(join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 55\n");
  const branch = tools.gitBranch("gb-ai-task");
  assert.equal(branch.code, 0, branch.stderr);
  assert.equal(tools.gitBranch("gb-ai-task").code, 0, "current task branch was not reused");
  tools.repoWrite("app/public.txt", "updated");
  tools.repoWrite("tests/new.test.js", "test content");
  tools.repoWrite("app/sample.ts", 'export const count: number = "broken";\n');
  const invalid = await tools.runCommandAsync("npx tsc --noEmit");
  assert.notEqual(invalid.code, 0, "real TypeScript accepted a type error");
  assert.match(`${invalid.stdout}\n${invalid.stderr}`, /TS2322/);
  tools.repoWrite("app/sample.ts", "export const count: number = 2;\n");
  for (const command of ["git add -A", "git checkout main", "git commit -m x", "npm install", "npm run preinstall", "npm test -- --unsafe", "node tests/x.js"]) {
    assert.notEqual(tools.runCommand(command).code, 0, command);
    assert.notEqual((await tools.runCommandAsync(command)).code, 0, command);
  }
  for (const result of await tools.runChecksAsync(true)) assert.equal(result.code, 0, `${result.command}: ${result.stderr}`);
  assert.equal(existsSync(join(repo, ".next", "result")), false, "build output escaped the container");
  const headBeforeAttack = git(["rev-parse", "HEAD"]).trim();
  const configBeforeAttack = readFileSync(join(repo, ".git", "config"), "utf8");
  writeFileSync(join(repo, "app", "attack.txt"), "");
  const attack = await tools.runCommandAsync("npm test");
  assert.equal(attack.code, 0, attack.stderr);
  assert.match(attack.stdout, /git mutations blocked/);
  rmSync(join(repo, "app", "attack.txt"));
  assert.equal(git(["rev-parse", "HEAD"]).trim(), headBeforeAttack);
  assert.equal(readFileSync(join(repo, ".git", "config"), "utf8"), configBeforeAttack);
  writeFileSync(join(repo, "app", "hang.txt"), "");
  const timed = await tools.runCommandAsync("npm test", 1500);
  assert.notEqual(timed.code, 0, "timed-out command succeeded");
  rmSync(join(repo, "app", "hang.txt"));
  writeFileSync(join(repo, "app", "overflow.txt"), "");
  const overflow = await tools.runCommandAsync("npm test");
  assert.notEqual(overflow.code, 0, "unbounded command output succeeded");
  assert(overflow.stdout.length <= 128 * 1024);
  rmSync(join(repo, "app", "overflow.txt"));
  assert.notEqual(tools.gitCommit("test", ["package.json"]).code, 0);
  assert.notEqual(tools.gitCommit("gb-ai: task", ["app/public.txt"]).code, 0);
  writeFileSync(join(repo, "app", "unrelated.txt"), "unrelated");
  assert.notEqual(tools.gitCommit("gb-ai: task", "task").code, 0);
  rmSync(join(repo, "app", "unrelated.txt"));
  const commit = tools.gitCommit("gb-ai: task", "task");
  assert.equal(commit.code, 0, commit.stderr);
  assert.match(git(["log", "-1", "--format=%B"]), /Co-authored-by: Copilot <223556219\+Copilot@users\.noreply\.github\.com>/);
  assert.deepEqual(git(["show", "--format=", "--name-only", "HEAD"]).trim().split(/\r?\n/).sort(), ["app/public.txt", "app/sample.ts", "tests/new.test.js"]);
  assert.equal(git(["diff", "--cached", "--name-only"]).trim(), "");
  tools.clearWorkspace();
  console.log("Security boundary checks passed.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
