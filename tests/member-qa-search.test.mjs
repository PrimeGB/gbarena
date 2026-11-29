import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync("app/members/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
}).outputText;

test("gaming ID fallback excludes QA players but retains other matching members", async () => {
  const profiles = [
    { id: "qa", username: "qa.test" },
    { id: "player", username: "RealPlayer" },
    { id: "unnamed", username: null },
  ];
  const accounts = profiles.map((profile) => ({ user_id: profile.id, platform: "pc", account_id: "SharedTag" }));
  const supabase = {
    from(table) {
      let ids;
      let excludeQa = false;
      let allowNull = false;
      const builder = {
        select() { return this; },
        ilike() { return this; },
        not(field, op, value) {
          if (field === "username" && op === "ilike" && value === "qa.%") excludeQa = true;
          return this;
        },
        or(filter) {
          if (filter === "username.is.null,username.not.ilike.qa.%") {
            excludeQa = true;
            allowNull = true;
          }
          return this;
        },
        in(field, values) { if (field === "id") ids = values; return this; },
        limit() { return this; },
        then(resolve) {
          const data = table === "gaming_accounts" ? accounts : ids
            ? profiles.filter((p) => ids.includes(p.id) && (!excludeQa || (p.username === null ? allowNull : !p.username.toLowerCase().startsWith("qa."))))
            : [];
          resolve({ data, error: null });
        },
      };
      return builder;
    },
  };
  const exports = {};
  new Function("require", "exports", source)((name) => {
    if (name === "../../lib/supabase") return { supabase };
    if (name === "next/link") return { default: ({ children, ...props }) => React.createElement("a", props, children) };
    if (name === "../components/PlayerSearchInput") return { default: () => null };
    return require(name);
  }, exports);

  const element = await exports.default({ searchParams: Promise.resolve({ q: "SharedTag" }) });
  const markup = renderToStaticMarkup(element);
  assert.doesNotMatch(markup, /qa\.test/);
  assert.match(markup, /RealPlayer/);
  assert.match(markup, /Unnamed Player/);
});
