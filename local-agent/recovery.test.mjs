// Recovery regression: an interrupted task whose commit already exists must not
// be committed twice. Run: node local-agent/recovery.test.mjs
import { createServer } from "node:http";
import { cpSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const repo = mkdtempSync(join(tmpdir(), "gb-recovery-"));
const state = mkdtempSync(join(tmpdir(), "gb-recovery-state-"));
mkdirSync(join(repo, "app"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "recovery", version: "0.0.0",
  scripts: { lint: "node --check app/verify.cjs", test: "node --test app/verify.cjs" } }));
writeFileSync(join(repo, ".gitignore"), "node_modules\n");
writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["app/**/*.ts"] }));
writeFileSync(join(repo, "app", "keep.ts"), "export const keep: string = 'keep';\n");
writeFileSync(join(repo, "app", "verify.cjs"), "require('node:assert/strict').equal(require('node:fs').readFileSync('app/third.txt','utf8'),'third');\n");
cpSync(new URL("../node_modules/typescript", import.meta.url), join(repo, "node_modules", "typescript"), { recursive: true });
writeFileSync(join(repo, "app", "keep.txt"), "keep");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "recovery@test.local"]);
git(["config", "user.name", "Recovery"]);
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");
const base = git(["branch", "--show-current"]).trim();
git(["checkout", "-q", "-b", "gb-ai-rec-1"]);
writeFileSync(join(repo, "app", "first.txt"), "first");
git(["add", "-A"]);
git(["commit", "-q", "-m", "gb-ai: rec-1"]);
git(["checkout", "-q", base]);
const before = git(["rev-list", "--count", "HEAD"]).trim();
const server = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
});
server.keepAliveTimeout = 60000;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

process.env.LOCAL_AGENT_TOKEN = "test-token";
process.env.CLOUD_URL = `http://127.0.0.1:${server.address().port}`;
process.env.REPO_DIR = repo;
process.env.AGENT_MODE = "commit";
process.env.LOCAL_AGENT_STATE_DIR = state;
process.env.APPROVAL_FILE = join(state, "approvals.json");
process.env.APPROVAL_LOG = join(state, "approvals.log");
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "repo_write", args: { path: "app/second.txt", content: "second" } },
  "Done.",
]);
process.argv.push("--e2e");

const { runTask } = await import("./index.mjs");

const task = {
  task_id: "rec-1",
  description: "Resume an interrupted task without duplicating the commit",
  requirements: [],
  priority: "normal",
  scope: "read, edit, branch, checks, commit-to-dev",
  approval: "auto",
  status: "running",
  lease_owner: "recovery-owner",
  version: 1,
  checkpoints: [{ at: "2026-11-30T00:00:00Z", completed: ["edited app/first.txt"], outstanding: [] }],
  completed_steps: ["edited app/first.txt"],
  outstanding_steps: [],
};

const result = await runTask(task, { resume: { step: 1, completed: task.completed_steps, outstanding: [] } });
const after = git(["rev-list", "--count", "HEAD"]).trim();

git(["checkout", "-q", "-b", "gb-ai-rec-2"]);
git(["checkout", "-q", base]);
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "repo_write", args: { path: "app/third.txt", content: "third" } },
  "Done.",
]);
const task2 = {
  task_id: "rec-2",
  description: "Resume after a crash between branch creation and commit",
  requirements: [],
  priority: "normal",
  scope: "read, edit, branch, checks, commit-to-dev",
  approval: "auto",
  status: "running",
  lease_owner: "recovery-owner",
  version: 2,
  completed_steps: [],
  outstanding_steps: ["prior outstanding work"],
};
const result2 = await runTask(task2, { resume: { step: 0, completed: [], outstanding: ["prior outstanding work"] } });
const branch2Log = git(["log", "gb-ai-rec-2", "--format=%s", "-5"]);

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failures += 1;
    console.error(`FAIL ${name} -> ${e instanceof Error ? e.message : "error"}`);
  }
};

check("recovery reports the existing commit", () => {
  if (!result.summary.includes("Already committed")) throw new Error(`summary: ${result.summary}`);
});
check("no duplicate commit was created", () => {
  if (after !== before) throw new Error(`commits ${before} -> ${after}`);
});
check("recovery kept the completed step", () => {
  if (!result.completed.includes("edited app/first.txt")) throw new Error(`completed: ${JSON.stringify(result.completed)}`);
});
check("branch without a commit is not treated as committed", () => {
  if (result2.summary.includes("Already committed")) throw new Error(`summary: ${result2.summary}`);
  if (!result2.summary.includes("Committed")) throw new Error(`summary: ${result2.summary}`);
  if (!branch2Log.toLowerCase().includes("gb-ai: rec-2")) throw new Error(`branch log: ${branch2Log}`);
});
check("verified recovery clears the completed outstanding work", () => {
  if (!result2.ok || result2.outstanding.length !== 0) throw new Error(`outstanding: ${JSON.stringify(result2.outstanding)}`);
});

server.close();
rmSync(repo, { recursive: true, force: true });
rmSync(state, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} recovery check(s) failed.`);
  process.exit(1);
}
console.log("\nRecovery checks passed.");