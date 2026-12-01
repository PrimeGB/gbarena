// Recovery path test: mock cloud returns an interrupted task; recover() leases it,
// resumes with its context, checkpoints, and posts a status-only result.
// Run: node local-agent/recover.test.mjs
import { createServer } from "node:http";
import { cpSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const repo = mkdtempSync(join(tmpdir(), "gb-recover-"));
const state = mkdtempSync(join(tmpdir(), "gb-recover-state-"));
mkdirSync(join(repo, "app"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "recover", version: "0.0.0",
  scripts: { lint: "node --check app/verify.cjs", test: "node --test app/verify.cjs" } }));
writeFileSync(join(repo, ".gitignore"), "node_modules\n");
writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["app/**/*.ts"] }));
writeFileSync(join(repo, "app", "keep.ts"), "export const keep: string = 'keep';\n");
writeFileSync(join(repo, "app", "verify.cjs"), "require('node:assert/strict').equal(require('node:fs').readFileSync('app/cloud.txt','utf8'),'recovered');\n");
cpSync(new URL("../node_modules/typescript", import.meta.url), join(repo, "node_modules", "typescript"), { recursive: true });
writeFileSync(join(repo, "app", "keep.txt"), "keep");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "recover@test.local"]);
git(["config", "user.name", "Recover"]);
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");

const task = {
  task_id: "cloud-1",
  description: "Recover a cloud task with durable context",
  requirements: ["create app/cloud.txt"],
  priority: "high",
  scope: "read, edit, branch, checks, commit-to-dev",
  approval: "auto",
  status: "running",
  plan: "create the file, then stop",
  specialist_findings: ["architecture: keep it small"],
  completed_steps: ["read package.json"],
  outstanding_steps: ["create app/cloud.txt"],
  checkpoints: [{ at: "2026-11-30T00:00:00Z", completed: ["read package.json"], outstanding: ["create app/cloud.txt"] }],
  recovery_count: 0,
};

let leased = false;
let claimBody = null;
let result = null;
let checkpoints = 0;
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
    if (data.action === "claim" && data.recover) {
      leased = true;
      claimBody = data;
      return send({ task: { ...task, status: "running", lease_owner: data.owner, version: 1 } });
    }
    if (data.action === "heartbeat") return send({ ok: true });
    if (data.action === "checkpoint") {
      checkpoints += 1;
      return send({ ok: true });
    }
    if (data.action === "result") {
      result = data;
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
  { tool: "repo_write", args: { path: "app/cloud.txt", content: "recovered" } },
  "Done.",
]);
process.argv.push("--e2e");

const { recover } = await import("./index.mjs");

const outcome = await recover();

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

check("interrupted task was leased", () => {
  if (!leased) throw new Error("lease not requested");
  if (!claimBody || claimBody.recover !== true || typeof claimBody.owner !== "string") {
    throw new Error(`claim body: ${JSON.stringify(claimBody)}`);
  }
});
check("recovery result was bound to owner and version", () => {
  if (!result || result.owner !== claimBody.owner || result.version !== 1) {
    throw new Error(`result: ${JSON.stringify(result)}`);
  }
});
check("recovery resumed and committed the task", () => {
  if (!result || result.status !== "done") throw new Error(`result: ${JSON.stringify(result)}`);
  if (!result.summary.includes("Recovered:")) throw new Error(`summary: ${result.summary}`);
  if (!result.summary.includes("Committed")) throw new Error(`summary: ${result.summary}`);
});
check("durable checkpoints were posted during recovery", () => {
  if (checkpoints === 0) throw new Error("no checkpoints posted");
});
check("recovery did not transmit source content", () => {
  if (JSON.stringify(result).includes('"content"')) throw new Error("source content leaked");
});
check("recovered file exists locally", () => {
  if (readFileSync(join(repo, "app", "cloud.txt"), "utf8") !== "recovered") throw new Error("file missing");
});
check("recovery reported one recovered task", () => {
  if (outcome.recovered !== 1 || outcome.failed !== 0) throw new Error(JSON.stringify(outcome));
});

server.close();
rmSync(repo, { recursive: true, force: true });
rmSync(state, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} recovery-path check(s) failed.`);
  process.exit(1);
}
console.log("\nRecovery-path checks passed.");