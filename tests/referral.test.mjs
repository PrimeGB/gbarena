import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";

// Transpile-on-require loader (same pattern as tests/web-search-providers.test.mjs).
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

const {
  sanitizeToken,
  referrerHostOf,
  parseAttribution,
  captureAttribution,
  loadAttribution,
  buildEventPayload,
  REFERRAL_STORAGE_KEY,
} = loadTs("lib/referral.ts");

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
  };
}

test("sanitizeToken normalizes and rejects unsafe values", () => {
  assert.equal(sanitizeToken("Disradar"), "disradar");
  assert.equal(sanitizeToken("  Game Battles! "), "game-battles");
  assert.equal(sanitizeToken("user@example.com"), null);
  assert.equal(sanitizeToken(""), null);
  assert.equal(sanitizeToken("   "), null);
  assert.equal(sanitizeToken(null), null);
  assert.equal(sanitizeToken(42), null);
  assert.equal(sanitizeToken("a").repeat(1), "a");
  assert.equal(sanitizeToken("x".repeat(100)).length, 64);
  assert.equal(sanitizeToken("UPPER_case-123"), "upper_case-123");
});

test("referrerHostOf returns hostname only and ignores internal hosts", () => {
  assert.equal(referrerHostOf("https://disradar.com/s/gamebattles/?x=1"), "disradar.com");
  assert.equal(referrerHostOf("https://www.google.com/search?q=gamebattles"), "www.google.com");
  assert.equal(referrerHostOf("https://gamebattles.app/home"), null);
  assert.equal(referrerHostOf("https://app.gamebattles.app/x"), null);
  assert.equal(referrerHostOf("not a url"), null);
  assert.equal(referrerHostOf(""), null);
  assert.equal(referrerHostOf(null), null);
});

test("parseAttribution precedence: utm_source > ref > referrer host", () => {
  const p1 = new URLSearchParams("utm_source=Zearches&utm_medium=directory&utm_campaign=launch");
  const a1 = parseAttribution(p1, "https://disradar.com/", "/home", 111);
  assert.deepEqual(a1, {
    source: "zearches", medium: "directory", campaign: "launch",
    referrerHost: "disradar.com", landingPath: "/home", ts: 111,
  });

  const p2 = new URLSearchParams("ref=Disdex");
  assert.equal(parseAttribution(p2, "https://example.org/")?.source, "disdex");

  const p3 = new URLSearchParams("");
  assert.equal(parseAttribution(p3, "https://www.reddit.com/r/Battlefield/")?.source, "www.reddit.com");

  assert.equal(parseAttribution(new URLSearchParams(""), "", "/home"), null);
  assert.equal(parseAttribution(new URLSearchParams(""), "https://gamebattles.app/home", "/home"), null);
});

test("parseAttribution sanitizes landing path (no query leakage)", () => {
  const a = parseAttribution(new URLSearchParams("utm_source=x"), null, "/ladders?ref=secret#frag");
  assert.equal(a.landingPath, "/ladders");
  const b = parseAttribution(new URLSearchParams("utm_source=x"), null, "https://evil.example/phish");
  assert.equal(b.landingPath, null);
});

test("captureAttribution is first-touch and persists", () => {
  const storage = memStorage();
  const first = captureAttribution(storage, new URLSearchParams("utm_source=disradar"), null, "/", 1000);
  assert.equal(first.isNew, true);
  assert.equal(first.attribution.source, "disradar");

  const second = captureAttribution(storage, new URLSearchParams("utm_source=other"), null, "/join", 2000);
  assert.equal(second.isNew, false);
  assert.equal(second.attribution.source, "disradar");
  assert.equal(second.attribution.ts, 1000);

  assert.equal(loadAttribution(storage).source, "disradar");
  assert.ok(storage.getItem(REFERRAL_STORAGE_KEY).includes("disradar"));
});

test("captureAttribution returns null when nothing attributable", () => {
  const storage = memStorage();
  const r = captureAttribution(storage, new URLSearchParams(""), "https://gamebattles.app/", "/");
  assert.deepEqual(r, { attribution: null, isNew: false });
  assert.equal(loadAttribution(storage), null);
});

test("loadAttribution rejects malformed stored values", () => {
  const storage = memStorage();
  storage.setItem(REFERRAL_STORAGE_KEY, "{not json");
  assert.equal(loadAttribution(storage), null);
  storage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ source: "a@b.com", ts: 1 }));
  assert.equal(loadAttribution(storage), null);
  storage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ source: "ok", ts: "soon" }));
  assert.equal(loadAttribution(storage), null);
});

test("buildEventPayload shapes events without personal data", () => {
  const attr = { source: "zearches", medium: null, campaign: null, referrerHost: null, landingPath: "/join", ts: 5 };
  assert.deepEqual(buildEventPayload("registration", attr), {
    type: "registration", source: "zearches", medium: null, campaign: null, referrerHost: null, path: "/join",
  });
  assert.deepEqual(buildEventPayload("discord_click", null, "/home"), {
    type: "discord_click", source: null, medium: null, campaign: null, referrerHost: null, path: "/home",
  });
});
