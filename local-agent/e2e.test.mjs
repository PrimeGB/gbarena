// Local end-to-end test: mock cloud + temp git repo + scripted local model.
// Verifies task claim, edit on a development branch, commit, and a status-only
// result returned to the cloud (no source code). Run: node local-agent/e2e.test.mjs
import { createServer } from "node:http";
import { cpSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const repo = mkdtempSync(join(tmpdir(), "gb-e2e-"));
const state = mkdtempSync(join(tmpdir(), "gb-e2e-state-"));
mkdirSync(join(repo, "app"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "e2e", version: "0.0.0",
  scripts: { lint: "node --check app/verify.cjs", test: "node --test app/verify.cjs" } }));
writeFileSync(join(repo, ".gitignore"), "node_modules\n");
writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, incremental: true }, include: ["app/**/*.ts"] }));
writeFileSync(join(repo, "app", "private-proof.ts"), "export const keep: string = 'keep';\n");
writeFileSync(join(repo, "app", "verify.cjs"), "require('node:assert/strict').equal(require('node:fs').readFileSync('app/new.txt','utf8'),'hello from local agent');\n");
cpSync(new URL("../node_modules/typescript", import.meta.url), join(repo, "node_modules", "typescript"), { recursive: true });
writeFileSync(join(repo, "app", "keep.txt"), "keep");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "e2e@test.local"]);
git(["config", "user.name", "E2E"]);
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");

const task = {
  task_id: "e2e-1",
  description: "Add a file and commit on a dev branch",
  requirements: ["create app/new.txt"],
  priority: "normal",
  scope: "read, edit, branch, checks, commit-to-dev",
  approval: "auto",
  status: "pending",
};

let claimed = false;
let posted = null;
let claimBody = null;
let heartbeats = 0;
const checkpoints = [];
const resultAttempts = [];
let dropNextResult = false;
const server = createServer((req, res) => {
  const send = (obj) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.method === "GET") return send({ tasks: [task] });
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const data = JSON.parse(body || "{}");
    if (data.action === "claim") {
      claimed = true;
      claimBody = data;
      return send({ task: { ...task, status: "running", lease_owner: data.owner, version: 1 } });
    }
    if (data.action === "heartbeat") {
      heartbeats += 1;
      return send({ ok: true });
    }
    if (data.action === "checkpoint") {
      checkpoints.push(data);
      return send({ ok: true });
    }
    if (data.action === "result") {
      resultAttempts.push(data.status);
      if (dropNextResult) {
        dropNextResult = false;
        req.socket.destroy();
        return;
      }
      posted = data;
      return send({ ok: true });
    }
    send({ error: "bad action" });
  });
});
server.keepAliveTimeout = 60000;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

process.env.LOCAL_AGENT_TOKEN = "test-token";
process.env.CLOUD_URL = `http://127.0.0.1:${port}`;
process.env.REPO_DIR = repo;
process.env.AGENT_MODE = "commit";
process.env.LOCAL_AGENT_STATE_DIR = state;
process.env.APPROVAL_FILE = join(state, "approvals.json");
process.env.APPROVAL_LOG = join(state, "approvals.log");
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "repo_read", args: { path: "package.json" } },
  { tool: "repo_write", args: { path: "app/new.txt", content: "hello from local agent" } },
  { tool: "run_command", args: { command: "git status" } },
  "PRIVATE MODEL TEXT MUST NOT LEAVE THIS MACHINE. Created app/new.txt.",
]);
process.argv.push("--e2e");

const { pollOnce } = await import("./index.mjs");
const { runCommand } = await import("./tools.mjs");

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

await pollOnce();

check("task was claimed", () => {
  if (!claimed) throw new Error("claim not received");
});
check("claim carried a worker owner", () => {
  if (!claimBody || typeof claimBody.owner !== "string" || claimBody.owner.length === 0) {
    throw new Error(`claim body: ${JSON.stringify(claimBody)}`);
  }
});
check("heartbeat renewed the lease", () => {
  if (heartbeats === 0) throw new Error("no heartbeat sent");
});
check("result was bound to owner and version", () => {
  if (!posted || posted.owner !== claimBody.owner || posted.version !== 1) {
    throw new Error(`result: ${JSON.stringify(posted)}`);
  }
});
check("result returned to cloud", () => {
  if (!posted) throw new Error("no result posted");
  if (posted.status !== "done") throw new Error(`status ${posted.status}`);
});
check("summary reports the edit and commit", () => {
  if (!posted.summary.includes("Edited 1 file(s)") || !posted.summary.includes("Committed")) {
    throw new Error(`summary: ${posted.summary}`);
  }
});
check("no source code transmitted", () => {
  const serialized = JSON.stringify(posted);
  if (serialized.includes("hello from local agent") || serialized.includes('"content"')) {
    throw new Error("source content leaked into the result");
  }
  if (serialized.includes("PRIVATE MODEL TEXT")) throw new Error("model output leaked into cloud result");
});
check("durable checkpoint posted to cloud", () => {
  if (checkpoints.length === 0) throw new Error("no checkpoint posted");
  const last = checkpoints[checkpoints.length - 1];
  if (!Array.isArray(last.completed) || last.completed.length === 0) throw new Error("checkpoint has no completed steps");
  if (JSON.stringify(last).includes("hello from local agent")) throw new Error("source content leaked into checkpoint");
});
check("file exists locally", () => {
  if (readFileSync(join(repo, "app", "new.txt"), "utf8") !== "hello from local agent") throw new Error("file missing");
});
check("commit created on a dev branch", () => {
  const branches = git(["branch", "--list", "gb-ai-*"]).trim();
  if (!branches.includes("gb-ai-e2e-1")) throw new Error(`branches: ${branches}`);
  const log = git(["log", "--oneline", "-1"]).trim();
  if (!log.toLowerCase().includes("e2e-1")) throw new Error(`log: ${log}`);
});
check("push is impossible", () => {
  if (runCommand("git push origin main").code === 0) throw new Error("push must be refused");
});
const attemptsBefore = resultAttempts.length;
const commitsBefore = git(["rev-list", "--count", "HEAD"]).trim();
dropNextResult = true;
await pollOnce();
check("lost result delivery does not falsely mark committed work failed", () => {
  if (resultAttempts.length !== attemptsBefore + 1 || resultAttempts.at(-1) !== "done") {
    throw new Error(`unexpected result attempts: ${resultAttempts}`);
  }
  if (git(["rev-list", "--count", "HEAD"]).trim() !== commitsBefore) throw new Error("duplicate commit created");
});
task.task_id = "e2e-no-action";
task.scope = "read";
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "PRIVATE_REPOSITORY_TEXT_IN_UNKNOWN_TOOL", args: {} },
  "Completed without reading anything.",
]);
await pollOnce();
check("unsupported completion claims cannot complete a repository task", () => {
  if (posted?.status !== "failed" || !posted.outstanding.includes("no verified repository action")) {
    throw new Error(`unexpected completion: ${JSON.stringify(posted)}`);
  }
  if (JSON.stringify(posted).includes("PRIVATE_REPOSITORY_TEXT")) throw new Error("untrusted tool name leaked into cloud status");
});
task.task_id = "e2e-checks-only";
task.scope = "checks";
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "run_command", args: { command: "npx tsc --noEmit" } },
  "Typecheck completed.",
]);
await pollOnce();
check("checks-only tasks can validate without edits, branches or commits", () => {
  if (posted?.status !== "done" || !checkpoints.at(-1).completed.includes("run_command succeeded")) {
    throw new Error(`unexpected checks result: ${JSON.stringify(posted)}`);
  }
  if (git(["branch", "--list", "gb-ai-e2e-checks-only"]).trim()) throw new Error("checks created a branch");
  if (git(["rev-list", "--count", "HEAD"]).trim() !== commitsBefore) throw new Error("checks created a commit");
});

server.close();
rmSync(repo, { recursive: true, force: true });
rmSync(state, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} e2e check(s) failed.`);
  process.exit(1);
}
console.log("\nLocal end-to-end checks passed.");