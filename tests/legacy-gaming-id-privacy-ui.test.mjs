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

function harness(viewedId, currentId, accountsError = null, empty = false) {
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
        async maybeSingle() { return { data: { username: "Player", gt_xbox: empty ? null : "PublicTag" }, error: null }; },
        then(resolve) {
          const data = table === "gaming_accounts"
            ? [{ id: "game", platform: "pc", category: "game", game: "game", account_id: "GameTag" }]
            : [{ id: "linked", service: "EA", account_id: "LinkedTag" }];
          resolve({ data: empty ? [] : data, error: table === "gaming_accounts" ? accountsError : null });
        },
      };
      return builder;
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

test("linked IDs are visible to visitors and owners", async () => {
  for (const currentId of [null, "other", "player"]) {
    const page = harness("player", currentId);
    page.render(); page.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(page.render(), /PublicTag/);
    assert.match(page.render(), /GameTag/);
    assert.match(page.render(), /LinkedTag/);
    assert.deepEqual(page.calls, ["profiles", "gaming_accounts", "profile_linked_ids"]);
  }
});

test("empty profiles and loading errors are visible to visitors", async () => {
  const page = harness("player", "other", null, true);
  page.render(); page.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(page.render(), /No gaming accounts linked yet/);
  const failed = harness("player", "other", { message: "Unavailable" });
  failed.render(); failed.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(failed.render(), /Gaming accounts could not be loaded: Unavailable/);
});
