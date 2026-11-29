import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  return exports;
}

for (const user of [null, { id: "player" }]) {
  test(`credit confirmation is absent before submission for ${user ? "signed-in players" : "visitors"}`, () => {
    const Component = load("app/components/GetCreditsBox.tsx", {
      "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
      "@/lib/supabase": { supabase: {} },
      "@/lib/creditPackages": load("lib/creditPackages.ts"),
      "@/lib/useUser": { useUser: () => ({ user, loading: false }) },
    }).default;
    const markup = renderToStaticMarkup(React.createElement(Component));
    assert.doesNotMatch(markup, /Request Sent|Your request for|<dialog/);
  });
}
