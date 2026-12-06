import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync("app/profile/gaming-accounts/page.tsx", "utf8") + "\nexport { GamingAccountsContent };\n", {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness(viewedId, currentId, rpcError = null) {
  const states = [];
  const effects = [];
  const calls = [];
  let index = 0;
  const react = {
    ...React,
    useState(initial) {
      const position = index++;
      if (!(position in states)) states[position] = typeof initial === "function" ? initial() : initial;
      return [states[position], (next) => { states[position] = typeof next === "function" ? next(states[position]) : next; }];
    },
    useEffect(effect) { if (!effects.length) effects.push(effect); },
  };
  const supabase = {
    from(table) {
      calls.push(table);
      const builder = {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        async maybeSingle() { return { data: { username: "Player" }, error: null }; },
        then(resolve) { resolve({ data: [], error: null }); },
      };
      return builder;
    },
    async rpc(name) {
      calls.push(name);
      return rpcError ? { data: null, error: rpcError } : { data: [{ gt_xbox: "PrivateTag" }], error: null };
    },
  };
  const exports = {};
  const mocks = {
    react,
    "next/link": { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/navigation": { useSearchParams: () => new URLSearchParams(viewedId ? `userId=${viewedId}` : "") },
    "../../../lib/useUser": { useUser: () => ({ user: currentId ? { id: currentId } : null, loading: false }) },
    "../../../lib/supabase": { supabase },
    "../../../lib/gamingAccounts": { gamingCategoryLabel: (v) => v, gamingGameLabel: (v) => v, gamingPlatformLabel: (v) => v },
    "../../../lib/ladderCatalog": { ladderPlatformLabel: (v) => v },
  };
  new Function("require", "exports", source)((name) => mocks[name] || require(name), exports);
  const render = () => { index = 0; return renderToStaticMarkup(exports.GamingAccountsContent()); };
  return { render, load: () => effects[0](), calls };
}

test("public gaming account pages never request private IDs", async () => {
  for (const currentId of [null, "other"]) {
    const page = harness("player", currentId);
    page.render(); page.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(page.render(), /Gaming IDs are private/);
    assert.deepEqual(page.calls, ["profiles"]);
  }
});

test("owners can see their IDs and private loading errors are visible", async () => {
  const page = harness("player", "player");
  page.render(); page.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(page.render(), /PrivateTag/);
  assert.ok(page.calls.includes("gb_my_legacy_profile_ids"));
  const failed = harness("player", "player", { message: "Unavailable" });
  failed.render(); failed.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(failed.render(), /Gaming accounts could not be loaded: Unavailable/);
});
