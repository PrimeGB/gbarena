import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(path, modules) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  new Function("require", "exports", code)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected import ${name}`);
    return modules[name];
  }, exports);
  return exports;
}

test("replaced runs abort the old run and stale cleanup cannot release the replacement", () => {
  const cancellation = load("lib/aiTools/cancel.ts", {});
  const first = cancellation.createRunController("same-user-run");
  const second = cancellation.createRunController("same-user-run");
  assert.equal(first.signal.aborted, true);
  cancellation.releaseRun("same-user-run", first);
  assert.equal(cancellation.cancelRun("same-user-run"), true);
  assert.equal(second.signal.aborted, true);
});

test("run cancellation requires authenticated staff and cannot target another user's run", async () => {
  const cancellation = load("lib/aiTools/cancel.ts", {});
  const victim = cancellation.createRunController("web:victim:known-run");
  const own = cancellation.createRunController("web:actor:known-run");
  const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-only";
  let staff = true;
  const route = load("app/api/ai/route.ts", {
    "@supabase/supabase-js": { createClient: () => ({ auth: { getUser: async (token) => ({
      data: { user: token === "valid" ? { id: "actor" } : null }, error: null,
    }) } }) },
    "@opennextjs/cloudflare": {},
    "@/lib/aiMemory": {}, "@/lib/aiPrompt": {}, "@/lib/ai/model": {},
    "@/lib/ai/workspace": {},
    "@/lib/ai/projectContext": {}, "@/lib/aiTools/security": {}, "@/lib/ai/ai-tools": {},
    "@/lib/aiTools": { ...cancellation, resolveIdentity: async () => ({ isStaff: staff }) },
  });
  const request = (token) => {
    const body = JSON.stringify({ cancelRunId: "known-run" });
    return new Request("https://example.test/api/ai", { method: "POST",
      headers: { origin: "https://example.test", "content-length": String(Buffer.byteLength(body)),
        ...(token ? { authorization: `Bearer ${token}` } : {}) }, body });
  };
  try {
    assert.equal((await route.POST(request())).status, 401);
    assert.equal(victim.signal.aborted, false);
    assert.equal((await route.POST(request("wrong"))).status, 401);
    staff = false;
    assert.equal((await route.POST(request("valid"))).status, 403);
    staff = true;
    assert.deepEqual(await (await route.POST(request("valid"))).json(), { cancelled: true });
    assert.equal(own.signal.aborted, true);
    assert.equal(victim.signal.aborted, false);
  } finally {
    cancellation.releaseRun("web:victim:known-run");
    for (const [name, value] of [["NEXT_PUBLIC_SUPABASE_URL", saved.url], ["NEXT_PUBLIC_SUPABASE_ANON_KEY", saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
