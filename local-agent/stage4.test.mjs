import { createServer } from "node:http";
import { cpSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { nextVersion, claimAllowed } from "../lib/localAgentVersion.ts";

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name} -> ${error instanceof Error ? error.message : "error"}`);
  }
};

check("result increments the version only from the expected version", () => {
  if (nextVersion(4, 4) !== 5) throw new Error("matching version did not increment");
  if (nextVersion(4, 3) !== null) throw new Error("stale version was accepted");
  if (nextVersion(undefined, 0) !== 1) throw new Error("legacy version did not increment");
});

check("stale claims cannot resurrect completed tasks", () => {
  if (claimAllowed("done", false)) throw new Error("done task was claimable");
  if (claimAllowed("failed", true)) throw new Error("failed task was recoverable");
  if (!claimAllowed("pending", false)) throw new Error("pending task was not claimable");
  if (!claimAllowed("running", true)) throw new Error("running task was not recoverable");
});

const repo = mkdtempSync(join(tmpdir(), "gb-stage4-"));
const state = mkdtempSync(join(tmpdir(), "gb-stage4-state-"));
mkdirSync(join(repo, "app"), { recursive: true });
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "stage4", version: "0.0.0",
  scripts: { lint: "node --check app/verify.cjs", test: "node --test app/verify.cjs" } }));
writeFileSync(join(repo, ".gitignore"), "node_modules\n");
writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["app/**/*.ts"] }));
writeFileSync(join(repo, "app", "keep.ts"), "export const keep: string = 'keep';\n");
writeFileSync(join(repo, "app", "verify.cjs"), "require('node:assert/strict').equal(require('node:fs').readFileSync('app/new.txt','utf8'),'must not commit');\n");
cpSync(new URL("../node_modules/typescript", import.meta.url), join(repo, "node_modules", "typescript"), { recursive: true });
writeFileSync(join(repo, "app", "keep.txt"), "keep");
const git = (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
git(["init", "-q"]);
git(["config", "user.email", "stage4@test.local"]);
git(["config", "user.name", "Stage4"]);
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");

let heartbeats = 0;
const server = createServer((req, res) => {
  const send = (obj, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.method === "GET") {
    return send({ tasks: [{ task_id: "stage4-1", description: "lease check", requirements: [], priority: "normal", scope: "read, edit, branch, commit-to-dev", approval: "auto", status: "pending" }] });
  }
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const data = JSON.parse(body || "{}");
    if (data.action === "heartbeat") {
      heartbeats += 1;
      if (heartbeats > 2) return send({ error: "Lease is not owned by this worker." }, 409);
      return send({ ok: true });
    }
    if (data.action === "checkpoint") return send({ ok: true });
    send({ ok: true });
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
  { tool: "repo_write", args: { path: "app/new.txt", content: "must not commit" } },
  "Done.",
]);
process.argv.push("--e2e");

const { runTask } = await import("./index.mjs");
const task = {
  task_id: "stage4-1",
  description: "lease check",
  requirements: [],
  priority: "normal",
  scope: "read, edit, branch, checks, commit-to-dev",
  approval: "auto",
  status: "running",
  lease_owner: "owner-1",
  version: 1,
};
const result = await runTask(task, { owner: "owner-1", version: 1 });

check("final lease check runs before commit", () => {
  if (heartbeats < 3) throw new Error(`expected a final heartbeat, got ${heartbeats}`);
});
check("lease loss before commit prevents the commit", () => {
  if (!result.summary.includes("Lease lost before commit")) throw new Error(`summary: ${result.summary}`);
  if (git(["branch", "--show-current"]).trim() !== "gb-ai-stage4-1") throw new Error("edit escaped the development branch");
  if (git(["rev-list", "--count", "HEAD"]).trim() !== "1") throw new Error("commit count changed");
});

const route = readFileSync(new URL("../app/api/local-agent/route.ts", import.meta.url), "utf8");
const local = readFileSync(new URL("../lib/aiTools/adapters/local.ts", import.meta.url), "utf8");
check("cloud result uses the version helper and running-status guard", () => {
  if (!route.includes("nextVersion(current.version, version)")) throw new Error("result version helper missing");
  if (!route.includes('.eq("status", "running")')) throw new Error("running-status guard missing");
});
check("founder checkpoint verifies running status in the update", () => {
  const checkpoint = local.slice(local.indexOf('name: "local_task_checkpoint"'));
  if (!checkpoint.includes('.eq("status", "running")')) throw new Error("checkpoint status guard missing");
});

server.close();
rmSync(repo, { recursive: true, force: true });
rmSync(state, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} Stage 4 check(s) failed.`);
  process.exit(1);
}
console.log("\nStage 4 checks passed.");