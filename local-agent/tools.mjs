// Host supervisor: repository code runs only in the isolated Docker executor.
import { constants, closeSync, existsSync, fstatSync, ftruncateSync, lstatSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "./config.mjs";

const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|md|sql|txt|yml|yaml|toml|html)$/i;
const MAX_FILE = 1024 * 1024;
const MAX_OUTPUT = 128 * 1024;
const SECRET = /(^|[._-])(secret|secrets|credential|credentials|password|token|key|keys)([._-]|$)|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|keystore)$/i;
const PROTECTED = /(^|\/)(local-agent|\.github)(\/|$)|^(app\/api\/local-agent\/|lib\/aiTools\/adapters\/(local|http)\.|lib\/localAgent(?:Version|Research)\.)|(^|\/)(dockerfile|docker-compose[^/]*|makefile|package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|config\.[^/]+|[^/]*\.config\.[^/]+|tsconfig[^/]*\.json)$/i;
const IMAGE = "gbarena-local-agent-executor:stage4";
const MARKER = "gb-agent-dedicated-workspace-v1\n";
let workspace = null;

function sensitiveName(name, directory = false) {
  return SECRET.test(name) && !(directory && name.toLowerCase() === "reset-password");
}

function root() {
  const path = resolve(config.repoDir);
  if (lstatSync(path).isSymbolicLink() || realpathSync(path) !== path) throw new Error("Workspace root must be canonical, without symlinks.");
  const agentRel = relative(path, fileURLToPath(import.meta.url));
  if (!agentRel.startsWith("..") && !isAbsolute(agentRel)) throw new Error("The agent's own checkout is not a dedicated workspace.");
  const gitDir = join(path, ".git");
  const marker = join(gitDir, "gb-agent-workspace");
  if (!lstatSync(gitDir).isDirectory() || lstatSync(gitDir).isSymbolicLink()) throw new Error("A dedicated, independent Git checkout is required.");
  const markerStat = lstatSync(marker);
  if (!markerStat.isFile() || markerStat.isSymbolicLink() || markerStat.nlink !== 1 || readFileSync(marker, "utf8") !== MARKER) throw new Error("Dedicated workspace marker missing.");
  if (path.includes(",")) throw new Error("Workspace path is incompatible with Docker bind mounts.");
  return path;
}

function pathParts(path, directory = false) {
  if (typeof path !== "string" || !path || path.includes("\0") || isAbsolute(path) || /^[a-z]:/i.test(path)) throw new Error("Invalid repository path.");
  const parts = path.replace(/\\/g, "/").split("/");
  if (parts.some((part, index) => !part || part === "." || part === ".." || part.startsWith(".") ||
    part.toLowerCase() === "node_modules" ||
    sensitiveName(part, directory || index < parts.length - 1))) throw new Error("Protected repository path.");
  return parts;
}

function safePath(path, edit = false) {
  const parts = pathParts(path);
  const normalized = parts.join("/");
  if (normalized.toLowerCase().split("/").includes("local-agent")) throw new Error("Agent control files are protected.");
  if (edit && PROTECTED.test(normalized)) throw new Error("Protected implementation, configuration or test file.");
  let current = root();
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    let stat;
    try { stat = lstatSync(current); } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (i !== parts.length - 1) throw new Error("Parent directory does not exist.");
      break;
    }
    if (stat.isSymbolicLink()) throw new Error("Symlinks are not allowed.");
    if (i < parts.length - 1 && !stat.isDirectory()) throw new Error("Invalid parent directory.");
    if (i === parts.length - 1 && (!stat.isFile() || stat.nlink !== 1)) throw new Error("Only regular, unlinked files are allowed.");
  }
  return { full: current, path: normalized };
}

function readSafe(path) {
  const { full } = safePath(path);
  const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_FILE) throw new Error("File is not a permitted regular text file.");
    return readFileSync(fd, "utf8");
  } finally { closeSync(fd); }
}

function allFiles() {
  const out = [];
  function walk(dir, prefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      try {
        pathParts(path, entry.isDirectory());
        if (path.toLowerCase().split("/").includes("local-agent") || ["node_modules", ".next"].includes(entry.name.toLowerCase())) continue;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) walk(join(dir, entry.name), path);
        else if (entry.isFile() && TEXT_EXT.test(path)) {
          safePath(path);
          out.push(path);
        }
      } catch { /* skip protected or inaccessible entries */ }
    }
  }
  walk(root());
  return out;
}

export function repoListFiles(glob) {
  const files = allFiles();
  if (!glob) return { count: files.length, paths: files.slice(0, 300) };
  const re = new RegExp("^" + String(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
  const paths = files.filter((p) => re.test(p)).slice(0, 300);
  return { count: paths.length, paths };
}

export function repoRead(path, maxLines = 400) {
  if (!TEXT_EXT.test(String(path))) throw new Error("Only text files can be read.");
  const text = readSafe(path);
  const lines = text.split("\n");
  const limit = Math.max(1, Math.min(400, Number(maxLines) || 400));
  return { path, lines: lines.length, content: lines.length > limit ? `${lines.slice(0, limit).join("\n")}\n…[truncated ${lines.length - limit} lines]` : text };
}

export function repoSearch(query, glob) {
  const q = String(query).toLowerCase();
  if (!q) return { query, count: 0, matches: [] };
  const matches = [];
  for (const p of allFiles()) {
    if (glob && !p.toLowerCase().includes(String(glob).toLowerCase())) continue;
    try { if (readSafe(p).toLowerCase().includes(q)) matches.push(p); } catch { /* skip */ }
    if (matches.length >= 30) break;
  }
  return { query, count: matches.length, matches };
}

function writeSafe(path, content, mustExist) {
  if (!workspace) throw new Error("Clean workspace baseline required.");
  if (!TEXT_EXT.test(String(path))) throw new Error("Only text files can be edited.");
  const file = safePath(path, true);
  const data = String(content);
  if (Buffer.byteLength(data) > MAX_FILE) throw new Error("File too large.");
  const flags = constants.O_WRONLY | (constants.O_NOFOLLOW || 0) | (mustExist ? 0 : constants.O_CREAT);
  const fd = openSync(file.full, flags, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Only regular, unlinked files are allowed.");
    ftruncateSync(fd, 0);
    writeFileSync(fd, data, "utf8");
  } finally { closeSync(fd); }
  workspace.edited.set(file.path, createHash("sha256").update(data).digest("hex"));
}

export function repoEdit(path, oldString, newString) {
  safePath(path, true);
  const text = readSafe(path);
  if (!oldString || !text.includes(oldString)) throw new Error("old_string not found in file.");
  writeSafe(path, text.replace(oldString, newString), true);
  return { path, edited: true };
}

export function repoWrite(path, content) {
  writeSafe(path, content, false);
  return { path, written: true };
}

const dockerHost = process.platform === "win32" ? "npipe:////./pipe/docker_engine" : "unix:///var/run/docker.sock";
const dockerConfig = join(dirname(fileURLToPath(import.meta.url)), ".docker-config-must-not-exist");
const dockerEnv = { PATH: process.env.PATH || "", SystemRoot: process.env.SystemRoot || "", DOCKER_CONFIG: dockerConfig };
const dockerBase = ["--host", dockerHost];
const failure = (message) => ({ code: 1, stdout: "", stderr: String(message).slice(0, MAX_OUTPUT) });

function docker(args, timeout = 30000) {
  if (existsSync(dockerConfig)) throw new Error("Untrusted Docker configuration path exists.");
  return execFileSync("docker", [...dockerBase, ...args], { env: dockerEnv, encoding: "utf8", timeout, maxBuffer: MAX_OUTPUT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

function imageId() {
  const [image] = JSON.parse(docker(["image", "inspect", IMAGE]));
  const cfg = image?.Config;
  const names = (cfg?.Env || []).map((s) => s.split("=")[0]);
  if (!/^sha256:[a-f0-9]{64}$/.test(image?.Id || "") || cfg?.Labels?.["org.gbarena.agent-executor"] !== "stage4-v1" ||
      cfg.User !== "node" || cfg.WorkingDir !== "/workspace" || (cfg.Entrypoint || []).length ||
      Object.keys(cfg.Volumes || {}).length || cfg.Healthcheck ||
      names.some((n) => !["PATH", "NODE_VERSION", "YARN_VERSION", "REPO_DIR"].includes(n))) {
    throw new Error("Executor image is not the locally provisioned trusted image.");
  }
  return image.Id;
}

function dependencyTarget(link, modules) {
  let path = link;
  for (let hops = 0; hops <= 40; hops++) {
    const rel = relative(modules, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("Dependency symlink escapes node_modules.");
    const parts = rel.split(sep);
    let cursor = modules;
    let followed = false;
    for (let i = 0; i < parts.length; i++) {
      cursor = join(cursor, parts[i]);
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        path = resolve(dirname(cursor), readlinkSync(cursor), ...parts.slice(i + 1));
        followed = true;
        break;
      }
    }
    if (!followed) {
      const canonical = relative(modules, realpathSync(cursor));
      if (!canonical || canonical === ".." || canonical.startsWith(`..${sep}`) || isAbsolute(canonical)) throw new Error("Dependency symlink escapes node_modules.");
      return;
    }
  }
  throw new Error("Dependency symlink chain is too long.");
}

function inspectWorkspace() {
  let count = 0;
  const repo = root();
  const modules = join(repo, "node_modules");
  if (existsSync(join(root(), ".git", "info", "attributes"))) throw new Error("Git attributes are not allowed.");
  function walk(dir, first = false) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (first && entry.name === ".git") continue;
      if (++count > 300000) throw new Error("Workspace is too large to validate.");
      const name = entry.name;
      if (/^(\.gitattributes$|\.env($|[._-])|\.npmrc$|\.yarnrc|\.netrc$|\.pypirc$|\.aws$|\.ssh$|\.vercel$)/i.test(name) ||
          sensitiveName(name, entry.isDirectory())) {
        throw new Error("Workspace contains a possible credential; use a sanitized snapshot.");
      }
      const full = join(dir, name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        const fromModules = relative(modules, full);
        if (!fromModules || fromModules === ".." || fromModules.startsWith(`..${sep}`) || isAbsolute(fromModules)) {
          throw new Error("Symlinks are allowed only beneath node_modules.");
        }
        try { dependencyTarget(full, modules); } catch { throw new Error("Dependency symlink target is invalid or escapes node_modules."); }
        continue;
      }
      if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) {
        throw new Error("Workspace contains a symlink, hard link or special file.");
      }
      if (stat.isDirectory()) walk(full);
    }
  }
  walk(repo, true);
}

function containerArgs(name, command, { writable = false, hideGit = false, buildOutput = false, timeout = 30000 } = {}) {
  const path = root();
  const image = imageId();
  if (buildOutput) {
    const output = lstatSync(join(path, ".next"));
    if (!output.isDirectory() || output.isSymbolicLink()) throw new Error("Provision an empty .next directory for isolated builds.");
  }
  return [
    "run", "--rm", "--name", name, "--pull=never", "--network=none",
    "--init", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only",
    "--pids-limit=128", "--memory=1g", "--cpus=1", "--user=1000:1000",
    "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=128m",
    "--mount", `type=bind,src=${path},dst=/workspace${writable ? "" : ",readonly"}`,
    ...(hideGit ? ["--tmpfs", "/workspace/.git:ro,nosuid,nodev,noexec,size=1m"] : []),
    ...(existsSync(join(path, "local-agent")) ? ["--tmpfs", "/workspace/local-agent:rw,nosuid,nodev,noexec,size=1m"] : []),
    ...(buildOutput ? ["--tmpfs", "/workspace/.next:rw,nosuid,nodev,noexec,size=512m"] : []),
    "--workdir=/workspace", "--env=HOME=/workspace", "--env=TMPDIR=/workspace/.next", "--env=GIT_CONFIG_NOSYSTEM=1",
    "--env=GIT_CONFIG_GLOBAL=/dev/null", "--env=GIT_TERMINAL_PROMPT=0",
    "--env=GIT_OPTIONAL_LOCKS=0", "--env=LC_ALL=C", image, "timeout", "--signal=KILL", `${Math.ceil(timeout / 1000)}s`, ...command,
  ];
}

function cleanupContainer(name) {
  try { docker(["rm", "-f", name], 15000); } catch { /* already stopped or daemon unavailable */ }
}

function container(command, options = {}) {
  const name = `gb-agent-${randomBytes(12).toString("hex")}`;
  try {
    const args = containerArgs(name, command, options);
    const stdout = docker(args, options.timeout || 30000);
    return { code: 0, stdout: stdout.slice(0, MAX_OUTPUT), stderr: "" };
  } catch (error) {
    return { code: error.status || 1, stdout: String(error.stdout || "").slice(0, MAX_OUTPUT), stderr: String(error.stderr || error.message).slice(0, MAX_OUTPUT) };
  } finally { cleanupContainer(name); }
}

async function containerAsync(command, options = {}) {
  const name = `gb-agent-${randomBytes(12).toString("hex")}`;
  let args;
  try { args = containerArgs(name, command, options); } catch (error) { return failure(error.message); }
  return new Promise((resolveResult) => {
    const child = spawn("docker", [...dockerBase, ...args], { env: dockerEnv, windowsHide: true });
    let stdout = "", stderr = "", finished = false, exceeded = false;
    const timer = setTimeout(() => { exceeded = true; child.kill(); cleanupContainer(name); }, options.timeout || 180000);
    const capture = (stream, chunk) => {
      if (exceeded) return;
      const text = chunk.toString();
      if (stream === "stdout") stdout += text;
      else stderr += text;
      if (stdout.length + stderr.length > MAX_OUTPUT) {
        exceeded = true;
        child.kill();
        cleanupContainer(name);
      }
    };
    child.stdout.on("data", (chunk) => capture("stdout", chunk));
    child.stderr.on("data", (chunk) => capture("stderr", chunk));
    const finish = (code, error = "") => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      cleanupContainer(name);
      resolveResult({ code: exceeded ? 1 : (code ?? 1), stdout: stdout.slice(0, MAX_OUTPUT), stderr: `${stderr}${error}${exceeded ? "\nTimeout or output limit exceeded." : ""}`.slice(0, MAX_OUTPUT) });
    };
    child.on("error", (error) => finish(1, error.message));
    child.on("close", (code) => finish(code));
  });
}

const gitOptions = [
  "-c", "safe.directory=/workspace", "-c", "core.fsmonitor=false",
  "-c", "core.hooksPath=/dev/null", "-c", "core.attributesFile=/dev/null",
  "-c", "commit.gpgsign=false", "-c", "core.pager=cat",
  "-c", "user.name=GB Local Agent", "-c", "user.email=local-agent@invalid",
  "--git-dir=/workspace/.git", "--work-tree=/workspace",
];
function git(args, writable = false) {
  try { inspectWorkspace(); } catch (error) { return failure(error.message); }
  return container(["git", ...gitOptions, ...args], { writable });
}

function status() {
  const result = git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"]);
  if (result.code !== 0) throw new Error(`Cannot inspect workspace: ${result.stderr}`);
  return result.stdout;
}

export function beginWorkspace(taskId) {
  workspace = null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/.test(String(taskId))) throw new Error("Invalid task ID.");
  if (status()) throw new Error("Workspace must be clean before starting a task.");
  workspace = { taskId: String(taskId), edited: new Map() };
  return { ok: true };
}

export function clearWorkspace() { workspace = null; }

const denied = () => failure("Command not allowed.");
const commands = {
  "npx tsc --noEmit": ["node", "node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"],
  "npm run lint": ["node", "/usr/local/lib/node_modules/npm/bin/npm-cli.js", "--ignore-scripts", "run", "lint"],
  "npm test": ["node", "/usr/local/lib/node_modules/npm/bin/npm-cli.js", "--ignore-scripts", "test"],
  "npm run build": ["node", "/usr/local/lib/node_modules/npm/bin/npm-cli.js", "--ignore-scripts", "run", "build"],
};
function prepareCheck(command) {
  if (!workspace || !Object.hasOwn(commands, command)) throw new Error("Command not allowed or no task workspace.");
  inspectWorkspace();
  return commands[command];
}
export function runCommand(command) {
  if (command === "git status") return git(["status", "--short"]);
  if (command === "git diff" && workspace && workspace.edited.size) {
    try {
      const paths = [...workspace.edited.keys()].map((p) => safePath(p, true).path);
      return git(["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--", ...paths]);
    } catch { return denied(); }
  }
  try { return container(prepareCheck(command), { hideGit: true, buildOutput: command === "npm run build", timeout: 180000 }); } catch (error) { return failure(error.message); }
}
export async function runCommandAsync(command, timeout = 180000) {
  if (command === "git status" || command === "git diff") return runCommand(command);
  const boundedTimeout = Number.isFinite(timeout) ? Math.min(180000, Math.max(1000, timeout)) : 180000;
  try { return await containerAsync(prepareCheck(command), { hideGit: true, buildOutput: command === "npm run build", timeout: boundedTimeout }); } catch (error) { return failure(error.message); }
}
export function runChecks(includeBuild = false) {
  return ["npx tsc --noEmit", "npm run lint", "npm test", ...(includeBuild ? ["npm run build"] : [])].map((command) => ({ command, ...runCommand(command) }));
}
export async function runChecksAsync(includeBuild = false) {
  const results = [];
  for (const command of ["npx tsc --noEmit", "npm run lint", "npm test", ...(includeBuild ? ["npm run build"] : [])]) {
    results.push({ command, ...(await runCommandAsync(command)) });
  }
  return results;
}
export function diffStat() { return git(["diff", "--no-ext-diff", "--no-textconv", "--stat", "--"]); }
export async function diffStatAsync() { return diffStat(); }

export function gitBranch(name) {
  if (!workspace || name !== `gb-ai-${workspace.taskId}`) return { code: 1, stdout: "", stderr: "Clean task workspace and task branch required." };
  try {
    if (status()) return { code: 1, stdout: "", stderr: "Workspace is dirty." };
    if (existsSync(join(root(), ".git", "info", "attributes")) || existsSync(join(root(), ".gitattributes"))) return failure("Git attributes are not allowed.");
    const ref = `refs/heads/${name}`;
    const exists = git(["for-each-ref", "--format=%(refname)", ref]);
    if (exists.code !== 0) return failure(`Cannot inspect task branch: ${exists.stderr}`);
    if (!exists.stdout.split(/\r?\n/).includes(ref)) return git(["checkout", "-b", name], true);
    const head = git(["rev-parse", "--verify", "HEAD^{commit}"]);
    const branch = git(["rev-parse", "--verify", `${ref}^{commit}`]);
    if (head.code !== 0 || branch.code !== 0 || !head.stdout.trim() || head.stdout.trim() !== branch.stdout.trim()) {
      return failure("Existing task branch does not match the clean workspace HEAD.");
    }
    const current = git(["rev-parse", "--abbrev-ref", "HEAD"]);
    if (current.code === 0 && current.stdout.trim() === name) return { code: 0, stdout: `Already on ${name}.`, stderr: "" };
    if (current.code !== 0) return failure(`Cannot inspect current branch: ${current.stderr}`);
    return git(["checkout", name], true);
  } catch (error) { return failure(error.message); }
}
export async function gitBranchAsync(name) { return gitBranch(name); }

export function gitCommit(message, paths) {
  if (typeof paths === "string" && workspace && paths === workspace.taskId) paths = [...workspace.edited.keys()];
  if (!workspace || !Array.isArray(paths) || !paths.length) return { code: 1, stdout: "", stderr: "Task baseline and explicit edited paths required." };
  try {
    if (message !== `gb-ai: ${workspace.taskId}`) throw new Error("Commit message must match the task ID.");
    const normalized = [...new Set(paths.map((p) => safePath(p, true).path))];
    if (normalized.some((p) => !workspace.edited.has(p)) || normalized.length !== workspace.edited.size) throw new Error("Paths do not match task edits.");
    if (existsSync(join(root(), ".git", "info", "attributes"))) throw new Error("Git attributes are not allowed.");
    for (const p of normalized) {
      let dir = root();
      const pieces = p.split("/");
      for (let i = 0; i < pieces.length; i++) {
        if (existsSync(join(dir, ".gitattributes"))) throw new Error("Git attributes are not allowed.");
        if (i < pieces.length - 1) dir = join(dir, pieces[i]);
      }
      if (createHash("sha256").update(readSafe(p)).digest("hex") !== workspace.edited.get(p)) throw new Error("Edited file changed outside the task.");
    }
    const records = status().split("\0").filter(Boolean);
    for (const rec of records) {
      if (rec.length < 4 || rec[0] !== " " && rec.slice(0, 2) !== "??" || !normalized.includes(rec.slice(3))) throw new Error("Workspace has staged or unrelated changes.");
    }
    if (!records.length) throw new Error("No changes to commit.");
    const branch = git(["symbolic-ref", "--short", "HEAD"]);
    if (branch.code || branch.stdout.trim() !== `gb-ai-${workspace.taskId}`) throw new Error("Not on the task branch.");
    const add = git(["--literal-pathspecs", "add", "--", ...normalized], true);
    if (add.code) return add;
    const staged = git(["diff", "--cached", "--name-only", "-z", "--no-ext-diff", "--no-textconv"]);
    if (staged.code || staged.stdout.split("\0").filter(Boolean).some((p) => !normalized.includes(p))) throw new Error("Unexpected staged changes.");
    return git(["--literal-pathspecs", "commit", "-m", `${message}\n\nCo-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`, "--", ...normalized], true);
  } catch (error) { return { code: 1, stdout: "", stderr: error.message }; }
}
export async function gitCommitAsync(message, paths) { return gitCommit(message, paths); }

export function alreadyCommitted(taskId) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/.test(String(taskId))) throw new Error("Invalid task ID.");
  const branch = `gb-ai-${taskId}`;
  const branchList = git(["branch", "--list", branch]);
  const hasBranch = branchList.code === 0 && !!branchList.stdout.trim();
  const log = git(["log", "--all", "--format=%s", "-1000"]);
  const marker = `gb-ai: ${taskId}`.toLowerCase();
  const hasCommit = log.code === 0 && log.stdout.split(/\r?\n/).some((line) => line.trim().toLowerCase() === marker);
  return { committed: hasCommit, branch, hasBranch, hasCommit };
}
export async function alreadyCommittedAsync(taskId) { return alreadyCommitted(taskId); }
