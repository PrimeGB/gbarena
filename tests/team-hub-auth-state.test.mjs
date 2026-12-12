import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);

function load(path, mocks = {}) {
  const source = readFileSync(path, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  return exports;
}

function renderTeamHub(user, authLoading) {
  const Page = load("app/team-hub/page.tsx", {
    react: { ...React, useEffect: () => {} },
    "next/link": {
      __esModule: true,
      default: ({ children, ...props }) => React.createElement("a", props, children),
    },
    "next/navigation": {
      useRouter: () => ({}),
      useSearchParams: () => new URLSearchParams(),
    },
    "../../lib/useUser": { useUser: () => ({ user, loading: authLoading }) },
    "../../lib/supabase": { supabase: {} },
    "../../lib/ladderCatalog": { ladderTitleForGame: () => "Team" },
    "../../lib/bf6TeamLadders": { getBf6TeamRosterSize: () => 32 },
  }).default;

  return renderToStaticMarkup(React.createElement(Page));
}

test("team registration waits for auth before showing the sign-in prompt", () => {
  const html = renderTeamHub(null, true);

  assert.match(html, /Checking your sign-in status/);
  assert.doesNotMatch(html, /Sign In Required|Create Account/);
});

test("team registration shows sign-in actions after auth resolves without a user", () => {
  const html = renderTeamHub(null, false);

  assert.match(html, /Sign In Required/);
  assert.match(html, /href="\/login"/);
  assert.match(html, /href="\/join"/);
});
