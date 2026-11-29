import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  return exports;
}

const config = load("next.config.ts", { "./lib/bf6TeamLadders": load("lib/bf6TeamLadders.ts") }).default;
const { getPathMatch } = require("next/dist/shared/lib/router/utils/path-match");
const { matchHas, prepareDestination } = require("next/dist/shared/lib/router/utils/prepare-destination");
const redirects = await config("test").redirects();

function redirect(input) {
  const url = new URL(input, "https://example.test");
  const query = Object.fromEntries(url.searchParams);
  for (const rule of redirects) {
    let params = getPathMatch(rule.source)(url.pathname);
    if (!params) continue;
    if (rule.has) {
      const matched = matchHas({ headers: {} }, query, rule.has);
      if (!matched) continue;
      params = { ...params, ...matched };
    }
    const result = prepareDestination({ destination: rule.destination, params, query, appendParamsToQuery: false });
    const search = new URLSearchParams(result.parsedDestination.query).toString();
    return result.parsedDestination.pathname + (search ? `?${search}` : "");
  }
  return null;
}

test("legacy RedSec paths resolve to the canonical ladder on each platform", () => {
  for (const platform of ["pc", "xbox", "playstation"]) {
    const legacy = `/ladders/${platform}/battlefield/redsec`;
    const canonical = `/ladders/${platform}/battlefield/battlefield-6/redsec`;
    for (const [source, target] of [
      [legacy, `${canonical}/rankings`],
      [`${legacy}/rules`, `${canonical}/rules`],
      [`${legacy}/redsec/rankings`, `${canonical}/rankings`],
      [`${canonical}`, `${canonical}/rankings`],
    ]) {
      assert.equal(redirect(`${source}?ref=example`), `${target}?ref=example`);
      assert.equal(redirect(target), null);
    }
  }
});

test("legacy RedSec query links retain other parameters without redirecting canonical links", () => {
  for (const path of ["/team-hub", "/teams/create", "/matches/create", "/matches/finder"]) {
    const result = redirect(`${path}?platform=xbox&category=battlefield&game=redsec&ladder=team&teamId=example`);
    const url = new URL(result, "https://example.test");
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("game"), "battlefield-6");
    assert.equal(url.searchParams.get("ladder"), "redsec");
    assert.equal(url.searchParams.get("platform"), "xbox");
    assert.equal(url.searchParams.get("teamId"), "example");
    assert.equal(redirect(result), null);
    assert.equal(redirect(`${path}?category=other&game=redsec`), null);
  }
});
