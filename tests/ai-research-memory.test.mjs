import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import https from "node:https";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => {
  const source = readFileSync(filename, "utf8");
  module._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, filename);
};

const http = require("../lib/aiTools/adapters/http.ts");
const { runWebSearch, webTools } = require("../lib/aiTools/adapters/web.ts");
const { memoryTools } = require("../lib/aiTools/adapters/memory.ts");
const { scanProject, refreshProjectIndex } = require("../lib/ai/projectIndex.ts");
const ctx = (env = {}, admin = null) => ({ env, admin, identity: { userId: "actor" }, signal: new AbortController().signal });
const tool = (tools, name) => tools().find((item) => item.name === name).handler;

test("search always uses the free public provider, ignores API keys and rejects credential queries", async () => {
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response([
      '<a class="result__a" href="https://example.com/docs">Public source</a>',
      '<a class="result__snippet" href="https://example.com/docs">Public result</a>',
    ].join(""), { headers: { "content-type": "text/html" } });
  };
  try {
    const result = await runWebSearch(ctx({ SEARCH_API_KEY: "test-tavily", BRAVE_SEARCH_API_KEY: "test-brave" }), "public documentation");
    assert.equal(result.provider, "duckduckgo");
    assert.deepEqual(result.failed_providers, []);
    assert(!JSON.stringify(result).includes("test-tavily"));
    assert(!JSON.stringify(result).includes("test-brave"));
    assert.equal(result.results[0].url, "https://example.com/docs");
    assert.equal(result.results[0].title, "Public source");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://html.duckduckgo.com/html/?q=public+documentation");
    assert.equal(calls[0].init.method, undefined);
    assert.equal(calls[0].init.redirect, "error");
    assert.equal(calls[0].init.body, undefined);
    await assert.rejects(runWebSearch(ctx({ SEARCH_API_KEY: "x" }), "password=unsafe"), /credentials/);
    assert.equal(calls.length, 1);
    globalThis.fetch = async () => { throw new Error("untrusted upstream detail"); };
    await assert.rejects(runWebSearch(ctx({ SEARCH_API_KEY: "test-tavily" }), "public topic"), (error) => {
      assert.match(error.message, /duckduckgo:request_failed/);
      assert(!error.message.includes("test-tavily"));
      assert(!error.message.includes("untrusted upstream detail"));
      return true;
    });
  } finally { globalThis.fetch = oldFetch; }
});

test("web fetch returns bounded, safe links resolved against the final URL", async () => {
  const oldPage = http.fetchPublicText;
  http.fetchPublicText = async () => ({
    url: "https://example.com/docs/page",
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: Buffer.from([
      '<a href="../guide?one=1&amp;two=2#part">Read <b>guide</b></a>',
      '<a href="../guide?one=1&amp;two=2">Duplicate</a>',
      '<a href="javascript:alert(1)">bad</a>',
      '<a href="http://127.0.0.1/private">private</a>',
      '<a href="https://example.com/?token=private">token</a>',
      '<script><a href="/fake">fake</a></script>',
      ...Array.from({ length: 25 }, (_, i) => `<a href="/page${i}">page ${i}</a>`),
    ].join("")),
  });
  try {
    const result = await tool(webTools, "web_fetch")(ctx(), { url: "https://example.com/redirect" });
    assert.equal(result.links.length, 20);
    assert.deepEqual(result.links[0], { url: "https://example.com/guide?one=1&two=2", text: "Read guide" });
    assert(!result.links.some((link) => /127\.0\.0\.1|token=|fake/.test(link.url)));
  } finally { http.fetchPublicText = oldPage; }
});

test("research tolerates one failed angle and substitutes retrievable sources", async () => {
  const oldFetch = globalThis.fetch;
  const oldPage = http.fetchPublicText;
  globalThis.fetch = async (input) => {
    const query = new URL(String(input)).searchParams.get("q") ?? "";
    if (query.endsWith("documentation")) return new Response("", { status: 503 });
    return new Response([
      '<a class="result__a" href="https://example.com/blocked">Blocked</a>',
      '<a class="result__snippet" href="https://example.com/blocked">snippet</a>',
      '<a class="result__a" href="https://example.com/public">Public</a>',
      '<a class="result__snippet" href="https://example.com/public">snippet</a>',
    ].join(""), { headers: { "content-type": "text/html" } });
  };
  http.fetchPublicText = async (_ctx, url) => {
    if (url.endsWith("blocked")) throw new Error("blocked");
    return { url: "https://example.com/final", body: Buffer.from("<p>evidence</p>") };
  };
  try {
    const result = await tool(webTools, "web_deep_research")(ctx({ SEARCH_API_KEY: "test" }), { query: "public topic", max_sources: 1 });
    assert.equal(result.failed_searches, 1);
    assert.deepEqual(result.search_failures, [{ query_index: 1, error: "All configured web search providers failed: duckduckgo:http_503, mojeek:http_503, bing:http_503." }]);
    assert.equal(result.sources[0].url, "https://example.com/final");
    assert.equal(result.sources[0].verified, true);
    assert.match(result.note, /not that its claims are true/);
  } finally { globalThis.fetch = oldFetch; http.fetchPublicText = oldPage; }
});

test("public fetch checks robots again at a redirect destination", async () => {
  const original = https.request;
  const calls = [];
  https.request = (options, callback) => {
    calls.push(`${options.host}${options.path}`);
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = (error) => { if (error) request.emit("error", error); };
    request.end = () => {
      queueMicrotask(() => {
        const response = new EventEmitter();
        response.headers = { "content-type": "text/plain" };
        response.statusCode = 200;
        response.resume = () => {};
        response.destroy = () => {};
        if (options.host === "8.8.8.8" && options.path === "/start") {
          response.statusCode = 302;
          response.headers.location = "https://1.1.1.1/secret";
        }
        callback(response);
        if (response.statusCode === 200) {
          const body = options.host === "1.1.1.1" ? "User-agent: *\nDisallow: /secret" : "User-agent: *\nAllow: /";
          response.emit("data", Buffer.from(body));
          response.emit("end");
        }
        request.emit("close");
      });
    };
    return request;
  };
  try {
    await assert.rejects(http.fetchPublicText(ctx(), "https://8.8.8.8/start"), /Robots policy/);
    assert.deepEqual(calls, ["8.8.8.8/robots.txt", "8.8.8.8/start", "1.1.1.1/robots.txt"]);
  } finally { https.request = original; }
});

function fakeAdmin({ current = null, archiveError = false, recallRows = [], updateResult = { id: "1" } } = {}) {
  const writes = [];
  const filters = [];
  const admin = {
    writes,
    filters,
    async rpc() { return { data: null, error: { message: "no auth" } }; },
    from(table) {
      const state = { table, action: "", payload: null };
      const chain = {
        select() { return chain; }, eq(column, value) { filters.push({ action: state.action, column, value }); return chain; }, or() { return chain; },
        textSearch() { state.action = "textSearch"; return chain; },
        limit() { return chain; }, order() { return chain; }, in() { return chain; },
        insert(payload) { state.action = "insert"; state.payload = payload; writes.push({ ...state }); return chain; },
        update(payload) { state.action = "update"; state.payload = payload; writes.push({ ...state }); return chain; },
        async single() { return { data: { id: "new" }, error: null }; },
        async maybeSingle() { return { data: state.action === "update" ? updateResult : current, error: null }; },
        then(resolve) {
          if (table === "ai_knowledge_versions" && archiveError) return resolve({ data: null, error: { message: "failure" } });
          return resolve({ data: state.action === "textSearch" ? recallRows : null, error: null });
        },
      };
      return chain;
    },
  };
  return admin;
}

test("knowledge records explicit provenance and recall returns metadata", async () => {
  const admin = fakeAdmin();
  await tool(memoryTools, "memory_remember")(ctx({}, admin), {
    category: "research", title: "Public fact", content: "Evidence", verification: "verified", source: "https://example.com/",
  });
  const stored = admin.writes[0].payload.source;
  assert.match(stored, /^gb-ai:v1:/);
  const reader = fakeAdmin({ recallRows: [{ id: "1", content: "Evidence", source: stored }] });
  const result = await tool(memoryTools, "memory_recall")(ctx({}, reader), { query: "Evidence", limit: 3 });
  assert.equal(result.source, "full_text");
  assert.equal(result.results[0].verification, "verified");
  assert.equal(result.results[0].source, "https://example.com/");
});

test("memory refuses secrets and unproven verification before writing", async () => {
  const admin = fakeAdmin();
  const remember = tool(memoryTools, "memory_remember");
  await assert.rejects(remember(ctx({}, admin), { category: "x", title: "t", content: "api_key=privatevalue" }), /Credentials/);
  await assert.rejects(remember(ctx({}, admin), { category: "x", title: "t", content: "fact", verification: "verified" }), /requires a source/);
  assert.equal(admin.writes.length, 0);
});

test("failed history archival blocks updating current knowledge", async () => {
  const admin = fakeAdmin({ current: { id: "1", version: 1, content: "old", source: null }, archiveError: true });
  await assert.rejects(tool(memoryTools, "memory_update")(ctx({}, admin), { id: "1", content: "new" }), /preserve knowledge history/);
  assert.equal(admin.writes.filter((write) => write.action === "update").length, 0);
});

test("changed knowledge defaults to assumed while preserving source", async () => {
  const admin = fakeAdmin({ current: {
    id: "1", version: 1, content: "old",
    source: 'gb-ai:v1:{"verification":"verified","source":"https://example.com/"}',
  } });
  await tool(memoryTools, "memory_update")(ctx({}, admin), { id: "1", content: "new" });
  const source = admin.writes.find((write) => write.action === "update").payload.source;
  assert.deepEqual(JSON.parse(source.slice("gb-ai:v1:".length)), { verification: "assumed", source: "https://example.com/" });
  assert(admin.filters.some((filter) => filter.action === "update" && filter.column === "version" && filter.value === 1));
});

test("concurrent changes cause a conflict without discarding history", async () => {
  for (const name of ["memory_update", "memory_remember"]) {
    const admin = fakeAdmin({
      current: { id: "1", version: 3, content: "old", source: null },
      updateResult: null,
    });
    const args = name === "memory_update" ? { id: "1", content: "new" } : { category: "x", title: "t", content: "new" };
    await assert.rejects(tool(memoryTools, name)(ctx({}, admin), args), /update conflict/);
    assert.equal(admin.writes[0].table, "ai_knowledge_versions");
    assert(admin.filters.some((filter) => filter.action === "update" && filter.column === "version" && filter.value === 3));
  }
});

test("project index stores path summaries rather than source and reports write failures", async () => {
  const entries = await scanProject(process.cwd());
  const entry = entries.find((item) => item.path === "lib/aiTools/adapters/web.ts");
  assert.equal(entry.summary, "ai-tool: lib/aiTools/adapters/web.ts");
  const admin = { from: () => ({ upsert: async () => ({ error: { message: "failure" } }) }) };
  await assert.rejects(refreshProjectIndex(admin, process.cwd()), /refresh failed/);
});
