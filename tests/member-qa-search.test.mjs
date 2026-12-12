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

test("member search uses public usernames and excludes QA players", async () => {
  const profiles = [
    { id: "qa", username: "qa.test", is_qa_account: true },
    { id: "player", username: "RealPlayer", is_qa_account: false },
    { id: "mailbox", username: "MailboxPlayer", is_qa_account: true },
    { id: "unnamed", username: null, is_qa_account: false },
  ];
  const queriedTables = [];
  const searchedFields = [];
  const supabase = {
    from(table) {
      queriedTables.push(table);
      let excludeQa = false;
      let requireUsername = false;
      const builder = {
        select() { return this; },
        ilike(field) { searchedFields.push(field); return this; },
        eq(field, value) {
          if (field === "is_qa_account" && value === false) excludeQa = true;
          return this;
        },
        not(field, op, value) {
          if (field === "username" && op === "is" && value === null) {
            requireUsername = true;
          }
          return this;
        },
        limit() { return this; },
        then(resolve) {
          const data = profiles.filter((p) => (!requireUsername || !!p.username) && p.username && (!excludeQa || !p.is_qa_account));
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

  const element = await exports.default({ searchParams: Promise.resolve({ q: "Player" }) });
  const markup = renderToStaticMarkup(element);
  assert.doesNotMatch(markup, /qa\.test/);
  assert.doesNotMatch(markup, /MailboxPlayer/);
  assert.match(markup, /RealPlayer/);
  assert.deepEqual(queriedTables, ["profiles"]);
  assert.deepEqual(searchedFields, ["username"]);
});
