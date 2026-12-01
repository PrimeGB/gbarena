// Local end-to-end test: mock cloud + temp git repo + scripted local model.
// Verifies task claim, edit on a development branch, commit, and a status-only
// result returned to the cloud (no source code). Run: node local-agent/e2e.test.mjs
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const repo = mkdtempSync(join(tmpdir(), "gb-e2e-"));
mkdirSync(join(repo, "app"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "e2e", version: "0.0.0" }));
writeFileSync(join(repo, "app", "keep.txt"), "keep");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "e2e@test.local"]);
git(["config", "user.name", "E2E"]);
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);

const task = {
  task_id: "e2e-1",
  description: "Add a file and commit on a dev branch",
  requirements: ["create app/new.txt"],
  priority: "normal",
  scope: "read, edit, branch, commit-to-dev",
  approval: "auto",
  status: "pending",
};

let claimed = false;
let posted = null;
let claimBody = null;
let heartbeats = 0;
const checkpoints = [];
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
      return send({ task: { ...task, status: "claimed", lease_owner: data.owner, version: 1 } });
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
      posted = data;
      return send({ ok: true });
    }
    send({ error: "bad action" });
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

process.env.LOCAL_AGENT_TOKEN = "test-token";
process.env.CLOUD_URL = `http://127.0.0.1:${port}`;
process.env.REPO_DIR = repo;
process.env.AGENT_MODE = "commit";
process.env.APPROVAL_FILE = join(repo, ".approvals.json");
process.env.APPROVAL_LOG = join(repo, ".approvals.log");
process.env.LOCAL_AGENT_SCRIPT = JSON.stringify([
  { tool: "repo_read", args: { path: "package.json" } },
  { tool: "repo_write", args: { path: "app/new.txt", content: "hello from local agent" } },
  { tool: "run_command", args: { command: "git status" } },
  "Done. Created app/new.txt and committed on the dev branch.",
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
  let threw = false;
  try {
    runCommand("git push origin main");
  } catch {
    threw = true;
  }
  if (!threw) throw new Error("push must be refused");
});

server.close();
rmSync(repo, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} e2e check(s) failed.`);
  process.exit(1);
}
console.log("\nLocal end-to-end checks passed.");