import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(
  new URL("../lib/aiTools/adapters/battlefieldNews.ts", import.meta.url),
  "utf8",
);
function loadAdapter(overrides = {}) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const moduleObject = { exports: {} };
  const dependencies = {
    "../../ai/model": { createModelClient: () => { throw new Error("Inference is not expected in these tests."); } },
    "../../ai/workspace": { runtimeModel: async () => { throw new Error("Inference is not expected in these tests."); } },
    "./web": {
      fetchWebPage: async () => { throw new Error("Network access is not expected in these tests."); },
      runWebSearch: async () => { throw new Error("Network access is not expected in these tests."); },
    },
    ...overrides,
  };
  new Function("require", "exports", "module", compiled)(
    (name) => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    moduleObject.exports,
    moduleObject,
  );
  return moduleObject.exports;
}

const { buildBattlefieldSlideSvg, isOfficialBattlefieldSource, weekStartMonday } = loadAdapter();

test("official Battlefield sources require HTTPS EA/Battlefield hosts and Battlefield paths", () => {
  assert.equal(isOfficialBattlefieldSource("https://www.ea.com/games/battlefield/battlefield-6/news"), true);
  assert.equal(isOfficialBattlefieldSource("https://battlefield.com/news/update"), true);
  assert.equal(isOfficialBattlefieldSource("http://www.ea.com/games/battlefield/battlefield-6/news"), false);
  assert.equal(isOfficialBattlefieldSource("https://ea.com.evil.example/battlefield/news"), false);
  assert.equal(isOfficialBattlefieldSource("https://www.ea.com/games/apex/news"), false);
});

test("weekly grouping uses Monday in UTC", () => {
  assert.equal(weekStartMonday(new Date("2026-12-07T00:01:00Z")), "2026-12-07");
  assert.equal(weekStartMonday(new Date("2026-12-06T23:59:00Z")), "2026-11-30");
});

test("slide text is escaped and remains a bounded static SVG", () => {
  const slide = buildBattlefieldSlideSvg({
    weekStart: "2026-12-07",
    title: "Battlefield <update>",
    summary: "EA says <script>alert(1)</script> is not part of this update.",
    bullets: ["Balance & stability", "No more <unsafe> markup"],
  });
  assert.match(slide, /^<svg /);
  assert.match(slide, /Battlefield &lt;update&gt;/);
  assert.match(slide, /Balance &amp; stability/);
  assert.doesNotMatch(slide, /<script>/);
  assert.ok(slide.length < 12000);
});

test("draft generation stops before fetching or inference when the shared model is not approved", async () => {
  let fetchCalls = 0;
  let modelCalls = 0;
  const adapter = loadAdapter({
    "../../ai/model": { createModelClient: () => { modelCalls += 1; } },
    "../../ai/workspace": {
      runtimeModel: async () => ({
        blocked: null,
        env: {},
        active: { provider: "openai", model: "test-model", configured: true },
      }),
    },
    "./web": { fetchWebPage: async () => { fetchCalls += 1; return {}; } },
  });
  const ctx = {
    admin: {
      from: () => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
      }),
    },
    env: {},
    signal: new AbortController().signal,
  };
  await assert.rejects(
    adapter.createBattlefieldNewsDraft(ctx, "run-id"),
    /verified Cloudflare Workers AI Free model is not active/,
  );
  assert.equal(fetchCalls, 0);
  assert.equal(modelCalls, 0);
});

test("draft generation falls back to verified Battlefield 6 articles on EA's official news index", async () => {
  const indexUrl = "https://www.ea.com/games/battlefield/news";
  const articleUrl = "https://www.ea.com/games/battlefield/battlefield-6/news/frozen-aces-update-overview";
  const fetchedUrls = [];
  let savedDraft;
  const adapter = loadAdapter({
    "../../ai/model": {
      createModelClient: () => ({
        config: {
          provider: "cloudflare",
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          configured: true,
        },
        chat: async (messages) => {
          assert.ok(messages[1].content.includes(articleUrl));
          return {
            text: JSON.stringify({
              status: "updated",
              title: "Battlefield 6: Frozen Aces",
              summary: "EA published an official Battlefield 6 update.",
              bullets: ["Frozen Aces introduces new seasonal content."],
            }),
          };
        },
      }),
    },
    "../../ai/workspace": {
      runtimeModel: async () => ({
        blocked: null,
        env: {},
        active: {
          provider: "cloudflare",
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          configured: true,
        },
      }),
    },
    "./web": {
      fetchWebPage: async (_ctx, url) => {
        fetchedUrls.push(url);
        if (url === indexUrl) {
          return {
            links: [
              { url: articleUrl, text: "Frozen Aces Update" },
              { url: "https://www.ea.com/games/apex/news/unrelated", text: "Apex update" },
              { url: "https://ea.com.evil.example/games/battlefield/battlefield-6/news/fake", text: "Fake update" },
            ],
          };
        }
        return { url, text: "Official EA Battlefield 6 update details." };
      },
    },
  });
  const ctx = {
    admin: {
      from: () => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
        insert(row) { savedDraft = row; return this; },
        single: async () => ({ data: { ...savedDraft, id: "draft-id" }, error: null }),
      }),
    },
    env: {},
    signal: new AbortController().signal,
  };

  const result = await adapter.createBattlefieldNewsDraft(ctx, "run-id");

  assert.deepEqual(fetchedUrls, [indexUrl, articleUrl]);
  assert.equal(result.draftId, "draft-id");
  assert.equal(result.status, "draft");
  assert.deepEqual(savedDraft.source_urls.map((source) => source.url), [articleUrl]);
});
