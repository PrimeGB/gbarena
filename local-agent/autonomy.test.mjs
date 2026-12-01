import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RESEARCH_SOURCES, researchProposal } from "../lib/localAgentResearch.mjs";
import { processLock, workerEnvironment, appendWorkerLog } from "./service.mjs";

const root = mkdtempSync(join(tmpdir(), "gb-autonomy-"));
const repo = join(root, "repo");
const state = join(root, "state");
mkdirSync(join(repo, ".git"), { recursive: true });
mkdirSync(join(repo, "app", "login", "reset-password"), { recursive: true });
mkdirSync(state);
writeFileSync(join(repo, ".git", "gb-agent-workspace"), "gb-agent-dedicated-workspace-v1\n");
writeFileSync(join(repo, "app", "sample.ts"), "export const example = 1;\n");
writeFileSync(join(repo, "app", "login", "reset-password", "page.tsx"), "export default function Page() { return null; }\n");
const calls = [];
const server = createServer((request, response) => {
  let raw = "";
  request.on("data", chunk => { raw += chunk; });
  request.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    calls.push(body);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(request.method === "GET" ? { tasks: [] }
      : body?.action === "research" ? { text: "Public reference", url: body.url }
      : { ok: true, heartbeat_at: new Date().toISOString(), queued_task: null }));
  });
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.REPO_DIR = repo;
process.env.LOCAL_AGENT_STATE_DIR = state;
process.env.LOCAL_AGENT_TOKEN = "test-token";
process.env.CLOUD_URL = `http://127.0.0.1:${server.address().port}`;
process.env.AUTONOMY_PROFILE = "research-proposals";
process.env.LOCAL_AGENT_WORKER_ID = "11111111-1111-4111-8111-111111111111";
process.env.AGENT_MODE = "auto";
process.argv.push("--e2e");
const { runTask, pollOnce, taskEligible } = await import("./index.mjs");
const { repoRead, repoListFiles } = await import("./tools.mjs");
const task = { task_id: "auto-research-20261201-1", description: "Research fixture", requirements: [],
  priority: "normal", approval: "auto", scope: "read", status: "running", version: 1, lease_owner: "fixture" };
const script = value => { process.env.LOCAL_AGENT_SCRIPT = JSON.stringify(value); };
const read = { tool: "repo_read", args: { path: "app/sample.ts", max_lines: 20 } };
const fetch = { tool: "web_fetch", args: { url: RESEARCH_SOURCES[0] } };
const proposal = { category: "testing", path: "app/sample.ts", line: 1, source: RESEARCH_SOURCES[0] };
after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); rmSync(root, { recursive: true, force: true }); });

test("persistent environment excludes production secrets and inherited scripting hooks", () => {
  const env = workerEnvironment({ repoDir: repo, stateDir: state, workerId: process.env.LOCAL_AGENT_WORKER_ID }, "test-token",
    { PATH: "safe", OPENAI_API_KEY: "not-inherited", NODE_OPTIONS: "--require malicious", LOCAL_AGENT_SCRIPT: "fake" });
  assert.equal(env.AUTONOMY_PROFILE, "research-proposals");
  assert.equal(env.AGENT_MODE, "manual");
  for (const key of ["OPENAI_API_KEY", "NODE_OPTIONS", "LOCAL_AGENT_SCRIPT"]) assert.equal(env[key], undefined);
});

test("singleton refuses an active process and releases only its own lock", () => {
  const release = processLock(state, "fixture");
  assert.throws(() => processLock(state, "fixture"), /already running/);
  release();
  assert.equal(existsSync(join(state, "fixture.lock")), false);
  const releaseAgain = processLock(state, "fixture");
  releaseAgain();
});

test("continuous logs rotate during a long-running process, retaining only one previous file", () => {
  const path = join(state, "fixture.log");
  appendWorkerLog(path, "first entry\n", 20);
  appendWorkerLog(path, "second entry\n", 20);
  assert.equal(readFileSync(`${path}.previous`, "utf8"), "first entry\n");
  appendWorkerLog(path, "third entry\n", 20);
  assert.equal(readFileSync(`${path}.previous`, "utf8"), "second entry\n");
  assert.equal(readFileSync(path, "utf8"), "third entry\n");
});

test("ordinary reset-password source routes remain readable without allowing credential folders", () => {
  assert.match(repoRead("app/login/reset-password/page.tsx").content, /Page/);
  assert.ok(repoListFiles().paths.includes("app/login/reset-password/page.tsx"));
  for (const path of ["credentials/private.ts", "passwords/file.ts", "prod-secrets/file.ts",
    "private-keys/file.ts", "../other.ts", ".env.local"]) assert.throws(() => repoRead(path));
});

test("unsafe scopes remain unclaimed and cannot be executed even in auto mode", async () => {
  for (const scope of ["read, edit", "read, checks", "read, branch", "read, commit-to-dev"]) {
    assert.equal(taskEligible({ scope }), false);
    const before = calls.length;
    await pollOnce({ tasks: [{ ...task, scope, status: "pending" }] });
    assert.equal(calls.length, before);
    assert.equal((await runTask({ ...task, scope })).ok, false);
    assert.equal(calls.length, before);
  }
});

test("research completion requires both an actual file read and public reference fetch", async () => {
  script([read, fetch, JSON.stringify({ proposal })]);
  const result = await runTask(task);
  assert.equal(result.ok, true);
  assert.deepEqual(result.proposal, proposal);
  assert.match(result.summary, /Unverified proposal/);
  for (const sequence of [[read, JSON.stringify({ proposal })], [fetch, JSON.stringify({ proposal })],
    [read, fetch, JSON.stringify({ proposal: { ...proposal, line: 999 } })]]) {
    script(sequence);
    const invalid = await runTask(task);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.proposal, null);
  }
});

test("research profile refuses model edits and commands despite auto approval", async () => {
  for (const call of [{ tool: "repo_write", args: { path: "app/unwanted.ts", content: "bad" } },
    { tool: "run_command", args: { command: "git status" } }]) {
    script([read, fetch, call, JSON.stringify({ proposal })]);
    assert.equal((await runTask(task)).ok, false);
    assert.equal(existsSync(join(repo, "app", "unwanted.ts")), false);
  }
});

test("invalid proposal lines receive bounded corrective feedback without weakening evidence checks", async () => {
  script([read, fetch, JSON.stringify({ proposal: { ...proposal, line: 100 } }), JSON.stringify({ proposal })]);
  const result = await runTask(task);
  assert.equal(result.ok, true);
  assert.deepEqual(result.proposal, proposal);
});

test("proposal parser rejects traversal, arbitrary text, unsupported sources and invalid lines", () => {
  for (const invalid of [{ path: "../secret.ts" }, { path: "source code: do stuff.ts" },
    { source: "https://example.com" }, { category: "arbitrary model prose" }, { line: 0 }, { line: 1.5 }]) {
    assert.equal(researchProposal({ ...proposal, ...invalid }), null);
  }
});

test("the real worker entrypoint selects continuous mode, repeats pulses and honors graceful stop", async () => {
  const before = calls.length;
  const child = spawn(process.execPath, [fileURLToPath(new URL("./index.mjs", import.meta.url))], {
    env: { ...process.env, LOCAL_AGENT_SCRIPT: "", OLLAMA_URL: process.env.CLOUD_URL,
      POLL_MS: "1000", HEARTBEAT_MS: "1000" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  const wait = () => new Promise(resolve => setTimeout(resolve, 50));
  try {
    let deadline = Date.now() + 10000;
    while (calls.slice(before).filter(call => call?.action === "pulse").length < 3 &&
           child.exitCode === null && Date.now() < deadline) await wait();
    assert.match(output, /Continuous research\/proposals only/);
    assert.ok(calls.slice(before).filter(call => call?.action === "pulse").length >= 3, output);
    writeFileSync(join(state, "stop.request"), "fixture");
    deadline = Date.now() + 5000;
    while (child.exitCode === null && Date.now() < deadline) await wait();
    assert.equal(child.exitCode, 0, output);
    assert.equal(calls.slice(before).at(-1).state, "offline");
    assert.equal(existsSync(join(state, "worker.lock")), false);
  } finally {
    if (child.exitCode === null) child.kill();
    await exit;
    if (existsSync(join(state, "stop.request"))) unlinkSync(join(state, "stop.request"));
  }
});
