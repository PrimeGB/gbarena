import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "app", "api", "feedback", "route.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const optionsSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "feedbackOptions.ts"), "utf8");
const optionsCompiled = ts.transpileModule(optionsSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const feedbackOptions = {};
new Function("exports", optionsCompiled)(feedbackOptions);

function loadHandler({ inboxError = null, user = true } = {}) {
  const calls = [];
  const exports = {};
  const createClient = () => ({
    auth: { getUser: async () => ({ data: { user: user ? { id: "player" } : null }, error: null }) },
    rpc: async (name, args) => { calls.push([name, args]); return { error: inboxError }; },
  });
  new Function("require", "exports", compiled)((name) => {
    if (name === "@supabase/supabase-js") return { createClient };
    if (name === "../../../lib/feedbackOptions") return feedbackOptions;
    throw new Error(`Unexpected import: ${name}`);
  }, exports);
  return { post: exports.POST, calls };
}

function request(token = "player-token", type = "Suggestion", fields = {}) {
  const headers = { origin: "https://example.test", "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request("https://example.test/api/feedback", {
    method: "POST",
    headers,
    body: JSON.stringify({ type, title: "Test title", details: "Test feedback details", ...fields }),
  });
}

test("feedback requires sign-in and leaves notification delivery to the database", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  const oldFetch = globalThis.fetch;
  let deliveries = 0;
  globalThis.fetch = async () => {
    deliveries += 1;
    throw new Error("Feedback must not send email directly");
  };
  try {
    const { post, calls } = loadHandler();
    assert.equal((await post(request(""))).status, 401);
    const response = await post(request());
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(calls[0][0], "gb_submit_community_feedback");
    assert.equal(calls.length, 1);
    assert.equal(deliveries, 0);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("bug report context is submitted to the staff queue", async () => {
  const { post, calls } = loadHandler();
  const response = await post(request("player-token", "Bug Report", { area: "Team ladders", device: "Phone", browser: "Safari" }));
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls[0][0], "gb_submit_community_feedback");
  assert.equal(calls[0][1].p_type, "Bug Report");
  assert.equal(calls[0][1].p_details, "Area: Team ladders\nDevice: Phone\nBrowser: Safari\n\nTest feedback details");
  assert.equal(calls.length, 1);
});

test("invalid bug report options and oversized combined details are rejected", async () => {
  const { post, calls } = loadHandler();
  for (const fields of [
    { area: "" },
    { area: "Team ladders\nFake" },
    { area: "Home page", device: "Invalid" },
    { area: "Home page", browser: "Invalid" },
    { area: "Home page", details: "x".repeat(5000) },
  ]) {
    assert.equal((await post(request("player-token", "Bug Report", fields))).status, 400);
  }
  assert.equal(calls.length, 0);
});

test("older bug report clients without area still submit", async () => {
  const { post, calls } = loadHandler();
  assert.equal((await post(request("player-token", "Bug Report"))).status, 200);
  assert.equal(calls[0][1].p_details, "Test feedback details");
});

test("feedback persistence failures are reported", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const failed = loadHandler({ inboxError: { message: "Too many submissions." } });
    assert.equal((await failed.post(request())).status, 400);
    assert.equal(failed.calls.length, 1);
  } finally {
    console.error = originalError;
  }
});
