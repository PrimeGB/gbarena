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

test("AI memory lazily loads the default Supabase client", async () => {
  let supabaseLoads = 0;
  const memory = load("lib/aiMemory.ts", {
    "@/lib/supabase": {
      get supabase() {
        supabaseLoads += 1;
        throw new Error("Missing Supabase environment variables.");
      },
    },
  });
  assert.equal(supabaseLoads, 0);
  await memory.recallKnowledge("staff operations", 6, {
    rpc: async () => ({ data: [], error: null }),
  });
  assert.equal(supabaseLoads, 0);
  await assert.rejects(memory.recallKnowledge("staff operations"), /Missing Supabase environment variables/);
  assert.equal(supabaseLoads, 1);
});

test("health route defers Supabase configuration until a request", async () => {
  let supabaseLoads = 0;
  const route = load("app/api/health/route.ts", {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabase": {
      get supabase() {
        supabaseLoads += 1;
        throw new Error("Missing Supabase environment variables.");
      },
    },
  });
  assert.equal(supabaseLoads, 0);
  const response = await route.GET();
  assert.equal(response.status, 503);
  assert.equal(supabaseLoads, 1);
  assert.equal((await response.json()).status, "degraded");
});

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

test("staff web AI proxies only authenticated, same-origin requests to its fixed Worker", async () => {
  const previous = { fetch: globalThis.fetch, vercel: process.env.VERCEL_ENV, worker: process.env.GB_AI_USE_WORKER };
  process.env.VERCEL_ENV = "production";
  process.env.GB_AI_USE_WORKER = "1";
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ reply: "safe mock response" }), {
      status: 202, headers: { "content-type": "application/json" },
    });
  };
  const route = load("app/api/ai/route.ts", {
    "@supabase/supabase-js": {}, "@opennextjs/cloudflare": {},
    "@/lib/aiMemory": {}, "@/lib/aiPrompt": {}, "@/lib/ai/model": {}, "@/lib/ai/workspace": {},
    "@/lib/ai/projectContext": {}, "@/lib/aiTools/security": {}, "@/lib/ai/ai-tools": {}, "@/lib/aiTools": {},
  });
  const body = JSON.stringify({ message: "Hello" });
  const request = (origin, input = body) => new Request("https://example.test/api/ai", {
    method: "POST", body: input, headers: {
      origin, "content-length": String(Buffer.byteLength(input)),
      authorization: "Bearer test-only", cookie: "must-not-forward",
    },
  });
  try {
    assert.equal((await route.POST(request("https://unrelated.test"))).status, 403);
    assert.equal((await route.POST(request("https://example.test", "null"))).status, 400);
    const response = await route.POST(request("https://example.test"));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { reply: "safe mock response" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://gbarena.kyle-mccutcheon58.workers.dev/api/ai");
    assert.equal(calls[0].init.headers.Authorization, "Bearer test-only");
    assert.equal(calls[0].init.headers.Cookie, undefined);
    assert.equal(calls[0].init.headers.Origin, "https://gbarena.kyle-mccutcheon58.workers.dev");
    assert.equal(calls[0].init.body, body);
    assert.equal(calls[0].init.redirect, "error");
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [key, value] of [["VERCEL_ENV", previous.vercel], ["GB_AI_USE_WORKER", previous.worker]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("authenticated web chat stops before model creation when shared zero-cost evidence is absent", async () => {
  const saved = {};
  for (const name of ["VERCEL_ENV", "GB_AI_USE_WORKER", "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
    saved[name] = process.env[name];
  }
  process.env.VERCEL_ENV = "production";
  process.env.GB_AI_USE_WORKER = "0";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "";
  let modelCreations = 0;
  const route = load("app/api/ai/route.ts", {
    "@supabase/supabase-js": { createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "staff-user" } }, error: null }) },
    }) },
    "@opennextjs/cloudflare": { getCloudflareContext: () => { throw new Error("Vercel runtime"); } },
    "@/lib/aiMemory": {},
    "@/lib/aiPrompt": {},
    "@/lib/ai/model": { createModelClient: () => { modelCreations += 1; throw new Error("Must not create a model."); } },
    "@/lib/ai/workspace": {
      runtimeModel: async () => ({ blocked: "No inference provider has independently verified, enforceable zero-cost billing." }),
    },
    "@/lib/ai/projectContext": {},
    "@/lib/aiTools/security": {},
    "@/lib/ai/ai-tools": {},
    "@/lib/aiTools": { resolveIdentity: async () => ({ isStaff: true }) },
  });
  const body = JSON.stringify({ message: "safe test" });
  const previousFetch = globalThis.fetch;
  let outboundRequests = 0;
  globalThis.fetch = async () => { outboundRequests += 1; throw new Error("Inference request must not be sent."); };
  try {
    const response = await route.POST(new Request("https://example.test/api/ai", {
      method: "POST",
      body,
      headers: {
        origin: "https://example.test",
        "content-length": String(Buffer.byteLength(body)),
        authorization: "Bearer test-token",
      },
    }));
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /zero-cost billing/);
    assert.equal(modelCreations, 0);
    assert.equal(outboundRequests, 0);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("authenticated streaming chat stops before constructing the AI SDK provider when blocked", async () => {
  const saved = {};
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
    saved[name] = process.env[name];
  }
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "";
  let providerCreations = 0;
  let streamCalls = 0;
  const route = load("app/api/ai/stream/route.ts", {
    "@supabase/supabase-js": { createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "staff-user" } }, error: null }) },
    }) },
    "@ai-sdk/openai": { createOpenAI: () => { providerCreations += 1; throw new Error("Must not create a provider."); } },
    ai: { streamText: () => { streamCalls += 1; throw new Error("Must not stream."); } },
    "@/lib/aiPrompt": {},
    "@/lib/aiTools": { resolveIdentity: async () => ({ isStaff: true }) },
    "@/lib/ai/ai-tools": {},
    "@/lib/ai/workspace": {
      runtimeModel: async () => ({ blocked: "No inference provider has independently verified, enforceable zero-cost billing." }),
    },
    "@/lib/ai/model": { getModelConfig: () => { throw new Error("Must not configure a provider."); } },
  });
  const body = JSON.stringify({ message: "safe test" });
  try {
    const response = await route.POST(new Request("https://example.test/api/ai/stream", {
      method: "POST",
      body,
      headers: {
        origin: "https://example.test",
        "content-length": String(Buffer.byteLength(body)),
        authorization: "Bearer test-token",
      },
    }));
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /zero-cost billing/);
    assert.equal(providerCreations, 0);
    assert.equal(streamCalls, 0);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
