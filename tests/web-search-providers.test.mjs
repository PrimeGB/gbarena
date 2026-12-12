import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";

// Transpile-on-require loader so the TS adapter (and its pure deps) can run
// under node --test without a build step. Type-only imports are erased.
const cache = new Map();
function loadTs(file) {
  const path = resolve(file);
  if (cache.has(path)) return cache.get(path);
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  cache.set(path, mod.exports);
  const localRequire = (spec) => {
    if (spec.startsWith(".")) {
      const base = join(dirname(path), spec);
      try { return loadTs(base.endsWith(".ts") ? base : `${base}.ts`); }
      catch { return loadTs(join(base, "index.ts")); }
    }
    return createRequire(import.meta.url)(spec);
  };
  new Function("require", "exports", "module", compiled)(localRequire, mod.exports, mod);
  cache.set(path, mod.exports);
  return mod.exports;
}

const { parseMojeekResults, parseBingResults, runWebSearch } = loadTs("lib/aiTools/adapters/web.ts");
const realFetch = globalThis.fetch;

const MOJEEK_HTML = `
  <li><h2><a href="https://example.com/mojeek-hit">Mojeek Hit</a></h2><p>Mojeek snippet text.</p></li>
  <li><h2><a href="https://example.com/mojeek-hit">Duplicate</a></h2><p>dup</p></li>
  <li><h2><a href="http://127.0.0.1/admin">Loopback</a></h2><p>blocked</p></li>
  <li><h2><a href="https://docs.example.org/guide">Guide</a></h2><p>Guide snippet.</p></li>`;
const BING_HTML = `
  <li class="b_algo"><h2><a href="https://example.com/bing-hit">Bing Hit</a></h2><p>Bing snippet text.</p></li>`;
const DDG_HTML = `
  <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fddg-hit">DDG Hit</a>
  <a class="result__snippet">DDG snippet text.</a></div>`;

function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const host = new URL(String(url)).hostname;
    calls.push(host);
    const route = routes[host];
    if (!route) throw new Error(`unexpected fetch host ${host}`);
    if (route.throw) throw route.throw;
    return new Response(route.html ?? "", { status: route.status ?? 200 });
  };
  return calls;
}
const ctx = {};

test("parseMojeekResults extracts h2 links, dedupes, drops loopback, honors limit", () => {
  const results = parseMojeekResults(MOJEEK_HTML, 10);
  assert.equal(results.length, 2);
  assert.deepEqual(results[0], { title: "Mojeek Hit", url: "https://example.com/mojeek-hit", snippet: "Mojeek snippet text." });
  assert.equal(results[1].title, "Guide");
  assert.equal(parseMojeekResults(MOJEEK_HTML, 1).length, 1);
});

test("parseBingResults extracts h2 links with snippets", () => {
  const results = parseBingResults(BING_HTML, 5);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0], { title: "Bing Hit", url: "https://example.com/bing-hit", snippet: "Bing snippet text." });
});

test("runWebSearch short-circuits on DuckDuckGo success", async () => {
  const calls = mockFetch({ "html.duckduckgo.com": { html: DDG_HTML } });
  try {
    const out = await runWebSearch(ctx, "nextjs streaming");
    assert.equal(out.provider, "duckduckgo");
    assert.equal(out.results[0].url, "https://example.com/ddg-hit");
    assert.deepEqual(out.failed_providers, []);
    assert.deepEqual(calls, ["html.duckduckgo.com"]);
  } finally { globalThis.fetch = realFetch; }
});

test("runWebSearch falls through DDG no_results to Mojeek", async () => {
  const calls = mockFetch({
    "html.duckduckgo.com": { html: "<html><body>No results.</body></html>" },
    "www.mojeek.com": { html: MOJEEK_HTML },
  });
  try {
    const out = await runWebSearch(ctx, "rare query terms");
    assert.equal(out.provider, "mojeek");
    assert.equal(out.results[0].title, "Mojeek Hit");
    assert.deepEqual(out.failed_providers, [{ provider: "duckduckgo", code: "no_results" }]);
    assert.deepEqual(calls, ["html.duckduckgo.com", "www.mojeek.com"]);
  } finally { globalThis.fetch = realFetch; }
});

test("runWebSearch chains http failure and empty results down to Bing", async () => {
  mockFetch({
    "html.duckduckgo.com": { status: 503 },
    "www.mojeek.com": { html: "<html><body>Nothing found</body></html>" },
    "www.bing.com": { html: BING_HTML },
  });
  try {
    const out = await runWebSearch(ctx, "another query");
    assert.equal(out.provider, "bing");
    assert.deepEqual(out.failed_providers, [
      { provider: "duckduckgo", code: "http_503" },
      { provider: "mojeek", code: "no_results" },
    ]);
  } finally { globalThis.fetch = realFetch; }
});

test("runWebSearch reports every provider failure when all fail", async () => {
  mockFetch({
    "html.duckduckgo.com": { status: 503 },
    "www.mojeek.com": { html: "<html></html>" },
    "www.bing.com": { throw: new TypeError("fetch failed") },
  });
  try {
    await assert.rejects(
      runWebSearch(ctx, "doomed query"),
      /^Error: All configured web search providers failed: duckduckgo:http_503, mojeek:no_results, bing:request_failed\.$/,
    );
  } finally { globalThis.fetch = realFetch; }
});

test("runWebSearch rejects credential-bearing queries before any fetch", async () => {
  const calls = mockFetch({});
  try {
    await assert.rejects(runWebSearch(ctx, "api_key=supersecretvalue123"), /credentials or source code/);
    assert.deepEqual(calls, []);
  } finally { globalThis.fetch = realFetch; }
});
