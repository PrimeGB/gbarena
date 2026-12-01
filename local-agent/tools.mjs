// Local tools: real repository read/search/edit, git branch/commit, and a strict
// command allowlist (typecheck, lint, tests, build). Never pushes or deploys.

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { config } from "./config.mjs";

const SKIP = new Set(["node_modules", ".next", ".git", ".tmp-ai-flow", ".tmp-ai-test"]);
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|md|sql|txt|yml|yaml|toml|html)$/i;

function safePath(p) {
  const resolved = resolve(config.repoDir, String(p));
  const rel = relative(config.repoDir, resolved);
  if (rel.startsWith("..") || rel.includes("..")) throw new Error("Path escapes the repository.");
  return resolved;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function allFiles() {
  return walk(config.repoDir).map((f) => relative(config.repoDir, f).replace(/\\/g, "/"));
}

export function repoListFiles(glob) {
  const files = allFiles();
  if (!glob) return { count: files.length, paths: files.slice(0, 300) };
  const re = new RegExp("^" + String(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
  const paths = files.filter((p) => re.test(p)).slice(0, 300);
  return { count: paths.length, paths };
}

export function repoRead(path, maxLines = 400) {
  const full = safePath(path);
  if (!existsSync(full)) throw new Error(`File not found: ${path}`);
  const text = readFileSync(full, "utf8");
  const lines = text.split("\n");
  const clipped = lines.length > maxLines ? `${lines.slice(0, maxLines).join("\n")}\n…[truncated ${lines.length - maxLines} lines]` : text;
  return { path, lines: lines.length, content: clipped };
}

export function repoSearch(query, glob) {
  const q = String(query).toLowerCase();
  const files = allFiles().filter((p) => TEXT_EXT.test(p) && (!glob || p.toLowerCase().includes(glob.toLowerCase())));
  const matches = [];
  for (const p of files) {
    try {
      const text = readFileSync(join(config.repoDir, p), "utf8");
      if (text.toLowerCase().includes(q)) matches.push(p);
    } catch {
      /* skip unreadable */
    }
    if (matches.length >= 30) break;
  }
  return { query, count: matches.length, matches };
}

export function repoEdit(path, oldString, newString) {
  const full = safePath(path);
  if (!existsSync(full)) throw new Error(`File not found: ${path}`);
  const text = readFileSync(full, "utf8");
  if (!text.includes(oldString)) throw new Error("old_string not found in file.");
  const updated = text.replace(oldString, newString);
  writeFileSync(full, updated, "utf8");
  return { path, edited: true };
}

export function repoWrite(path, content) {
  const full = safePath(path);
  writeFileSync(full, String(content), "utf8");
  return { path, written: true };
}

function run(bin, args, timeoutMs = 180000) {
  const exe = process.platform === "win32" && (bin === "npx" || bin === "npm") ? `${bin}.cmd` : bin;
  try {
    const stdout = execFileSync(exe, args, { cwd: config.repoDir, encoding: "utf8", timeout: timeoutMs });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    return { code: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? String(error.message) };
  }
}

export function runCommand(command) {
  const parts = String(command).trim().split(/\s+/);
  const [bin, ...args] = parts;
  if (bin === "git") {
    const sub = args[0];
    if (sub === "push") throw new Error("Refusing to push. Production pushes require explicit approval outside this agent.");
    if (["status", "diff", "branch", "add", "commit", "checkout"].includes(sub)) return run("git", args);
    throw new Error(`Git command not allowed: ${sub}`);
  }
  if (bin === "npx" && (args[0] === "tsc" || args[0] === "eslint")) return run("npx", args);
  if (bin === "npm" && (args[0] === "run" || args[0] === "test")) return run("npm", args);
  if (bin === "npm" && args[0] === "install") return run("npm", args, 300000);
  if (bin === "node" && args[0] && args[0].startsWith("tests/")) return run("node", args);
  throw new Error(`Command not allowed: ${command}`);
}

export function runCommandAsync(command, timeout = 180000) {
  const parts = String(command).trim().split(/\s+/);
  const [bin, ...args] = parts;
  if (bin === "git") {
    const sub = args[0];
    if (sub === "push") return Promise.resolve({ code: 1, stdout: "", stderr: "Refusing to push." });
    if (!["status", "diff", "branch", "add", "commit", "checkout"].includes(sub)) {
      return Promise.resolve({ code: 1, stdout: "", stderr: `Git command not allowed: ${sub}` });
    }
  } else if (bin === "npx" && (args[0] === "tsc" || args[0] === "eslint")) {
    // allowed
  } else if (bin === "npm" && (args[0] === "run" || args[0] === "test")) {
    // allowed
  } else if (bin === "npm" && args[0] === "install") {
    timeout = 300000;
  } else if (bin === "node" && args[0] && args[0].startsWith("tests/")) {
    // allowed
  } else {
    return Promise.resolve({ code: 1, stdout: "", stderr: `Command not allowed: ${command}` });
  }
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: process.cwd(), windowsHide: true });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: 1, stdout, stderr: `${stderr}\nTimed out after ${timeout}ms` });
    }, timeout);
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => finish({ code: 1, stdout, stderr: `${stderr}\n${error.message}` }));
    child.on("close", (code) => finish({ code: code ?? 1, stdout, stderr }));
  });
}

export async function runChecksAsync(includeBuild = false) {
  const commands = ["npx tsc --noEmit", "npm run lint", "npm test"];
  if (includeBuild) commands.push("npm run build");
  const results = [];
  for (const command of commands) {
    results.push({ command, ...(await runCommandAsync(command)) });
  }
  return results;
}

export function runChecks(includeBuild = false) {
  const commands = ["npx tsc --noEmit", "npm run lint", "npm test"];
  if (includeBuild) commands.push("npm run build");
  return commands.map((command) => ({ command, ...runCommand(command) }));
}

export function diffStat() {
  return run("git", ["diff", "--stat"]);
}

export function gitBranch(name) {
  const list = run("git", ["branch", "--list", String(name)]);
  const exists = list.code === 0 && list.stdout.trim().length > 0;
  return run("git", exists ? ["checkout", String(name)] : ["checkout", "-b", String(name)]);
}

export function gitCommit(message) {
  run("git", ["add", "-A"]);
  return run("git", ["commit", "-m", String(message)]);
}

export function alreadyCommitted(taskId) {
  const branch = `gb-ai-${String(taskId)}`;
  const marker = `gb-ai: ${String(taskId)}`.trim().toLowerCase();
  const branchList = run("git", ["branch", "--list", branch]);
  const hasBranch = branchList.code === 0 && branchList.stdout.trim().length > 0;
  const branchLog = hasBranch ? run("git", ["log", branch, "--format=%s", "-50"]) : { code: 1, stdout: "" };
  const allLog = run("git", ["log", "--all", "--format=%s"]);
  const hasCommit = [branchLog, allLog].some(
    (result) =>
      result.code === 0 &&
      result.stdout
        .split(/\r?\n/)
        .some((line) => line.trim().toLowerCase() === marker),
  );
  return { committed: hasCommit, branch, hasBranch, hasCommit };
}
