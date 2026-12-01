import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
let task;
let beforeUpdate;
const clone = (value) => structuredClone(value);
const client = {
  from() {
    let update;
    const filters = [];
    const query = {
      select() { return query; },
      update(value) { update = value; return query; },
      eq(key, value) { filters.push((row) => row[key] === value); return query; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return query; },
      gt(key, value) { filters.push((row) => row[key] > value); return query; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return query; },
      order() { return query; },
      limit() { return query; },
      async maybeSingle() {
        if (update && beforeUpdate) { const hook = beforeUpdate; beforeUpdate = null; hook(); }
        if (!task || !filters.every((filter) => filter(task))) return { data: null, error: null };
        if (update) Object.assign(task, Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)));
        return { data: clone(task), error: null };
      },
      then(resolve, reject) {
        return query.maybeSingle().then(({ data, error }) => ({ data: data ? [data] : [], error })).then(resolve, reject);
      },
    };
    return query;
  },
};

function compile(path, imports = {}) {
  const filename = new URL(path, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = new Module(filename);
  mod.require = (name) => name in imports ? imports[name] : require(name);
  mod._compile(output, filename);
  return mod.exports;
}
const version = compile("../lib/localAgentVersion.ts");
const route = compile("../app/api/local-agent/route.ts", {
  "@supabase/supabase-js": { createClient: () => client },
  "@/lib/localAgentVersion": version,
});
const local = compile("../lib/aiTools/adapters/local.ts", { "../../localAgentVersion": version });
const post = (body, token = "test-token") => route.POST(new Request("https://example.test/api/local-agent", {
  method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
}));
const claim = () => post({ action: "claim", taskId: task.task_id, owner: "worker", recover: true });
const owned = (action, extra = {}) => post({ action, taskId: task.task_id, owner: "worker", version: task.version, ...extra });

beforeEach(() => {
  process.env.LOCAL_AGENT_TOKEN = "test-token";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  beforeUpdate = null;
  task = { task_id: "fixture-1", description: "harmless fixture", status: "pending", version: 0,
    lease_owner: null, lease_expires_at: null, checkpoint_count: 0, recovery_count: 0, checkpoints: [] };
});

test("valid authentication succeeds; absent and wrong credentials fail closed", async () => {
  for (const token of ["", "wrong"]) {
    const response = await route.GET(new Request("https://example.test/api/local-agent", { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(response.status, 401);
  }
  assert.equal((await route.GET(new Request("https://example.test/api/local-agent", { headers: { authorization: "Bearer test-token" } }))).status, 200);
  assert.equal((await post(null)).status, 400);
});

test("claim, heartbeat, checkpoint and result preserve fencing and increment lifecycle versions", async () => {
  assert.equal((await claim()).status, 200);
  assert.equal(task.version, 1);
  assert.equal(task.status, "running");
  assert.equal((await owned("heartbeat")).status, 200);
  assert.equal((await owned("checkpoint", { completed: ["fixture checked"] })).status, 200);
  assert.equal(task.checkpoint_count, 1);
  assert.equal((await owned("result", { status: "done", summary: "Fixture completed." })).status, 200);
  assert.equal(task.version, 2);
  assert.equal(task.lease_owner, null);
  assert.equal((await claim()).status, 409);
  assert.equal((await post({ action: "result", taskId: task.task_id, owner: "worker", version: 1, status: "failed" })).status, 409);
});

test("terminal and unknown states cannot be claimed even with leftover active ownership", async () => {
  for (const status of ["done", "failed", "cancelled", "stale", "unknown"]) {
    Object.assign(task, { status, lease_owner: "worker", lease_expires_at: new Date(Date.now() + 60000).toISOString() });
    assert.equal((await claim()).status, 409, status);
  }
});

test("an expired worker is recoverable with a new version, but stale updates are rejected", async () => {
  await claim();
  task.lease_expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await post({ action: "claim", taskId: task.task_id, owner: "replacement", recover: true })).status, 200);
  assert.equal(task.version, 2);
  assert.equal(task.recovery_count, 1);
  assert.equal((await post({ action: "heartbeat", taskId: task.task_id, owner: "worker", version: 1 })).status, 409);
});

test("recovery cannot overwrite a concurrent heartbeat", async () => {
  await claim();
  task.lease_expires_at = new Date(Date.now() - 1000).toISOString();
  beforeUpdate = () => { task.lease_expires_at = new Date(Date.now() + 60000).toISOString(); };
  assert.equal((await post({ action: "claim", taskId: task.task_id, owner: "replacement", recover: true })).status, 409);
  assert.equal(task.lease_owner, "worker");
});

test("cancellation during heartbeat, checkpoint or result cannot resurrect a task", async () => {
  for (const action of ["heartbeat", "checkpoint", "result"]) {
    Object.assign(task, { status: "running", version: 1, lease_owner: "worker", lease_expires_at: new Date(Date.now() + 60000).toISOString() });
    beforeUpdate = () => { task.status = "cancelled"; task.version = 2; task.lease_owner = null; };
    assert.equal((await owned(action, { status: "done" })).status, 409, action);
    assert.equal(task.status, "cancelled");
  }
});

test("worker updates reject expiry between reading and writing", async () => {
  await claim();
  beforeUpdate = () => { task.lease_expires_at = new Date(Date.now() - 60000).toISOString(); };
  assert.equal((await owned("checkpoint")).status, 409);
  assert.equal(task.checkpoint_count, 0);
});

test("Founder cancellation is version-fenced and terminal", async () => {
  const cancel = local.localTools().find((tool) => tool.name === "local_cancel_task");
  const ctx = { admin: client };
  assert.equal((await cancel.handler(ctx, { task_id: task.task_id, version: 0 })).status, "cancelled");
  assert.equal(task.version, 1);
  await assert.rejects(() => cancel.handler(ctx, { task_id: task.task_id, version: 1 }), /terminal/);
  assert.equal((await claim()).status, 409);
});

test("Founder checkpoints require the current active worker lease", async () => {
  const checkpoint = local.localTools().find((tool) => tool.name === "local_task_checkpoint");
  await claim();
  await assert.rejects(() => checkpoint.handler({ admin: client }, { task_id: task.task_id }), /owner and version/);
  task.lease_expires_at = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(() => checkpoint.handler({ admin: client }, { task_id: task.task_id, owner: "worker", version: 1 }), /expired/);
});
