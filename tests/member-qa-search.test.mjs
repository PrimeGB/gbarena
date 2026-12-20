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
  const rpcCalls = [];
  const supabase = {
    rpc(name, args) {
      rpcCalls.push({ name, args });
      return Promise.resolve({
        data: {
          players: [{ id: "player", username: "RealPlayer", xp: 0, wins: 0, losses: 0, recently_active: false, has_team: false }],
          total: 1,
          page: 1,
          pageSize: 12,
          totalPages: 1,
        },
        error: null,
      });
    },
  };
  const exports = {};
  new Function("require", "exports", source)((name) => {
    if (name === "../../lib/supabase") return { supabase };
    if (name === "../../lib/gamingAccounts") return {
      gamingGames: [{ category: "battlefield", value: "battlefield-6", label: "Battlefield 6" }],
      gamingPlatforms: [{ value: "xbox", label: "Xbox Gamertag" }],
    };
    if (name === "../../lib/playerRank") return {
      rankFromXp: () => ({ title: "Rookie I" }),
    };
    if (name === "next/link") return { default: ({ children, ...props }) => React.createElement("a", props, children) };
    if (name === "../components/PlayerSearchInput") return { default: () => null };
    return require(name);
  }, exports);

  const element = await exports.default({ searchParams: Promise.resolve({ q: "Player" }) });
  const markup = renderToStaticMarkup(element);
  assert.doesNotMatch(markup, /qa\.test/);
  assert.doesNotMatch(markup, /MailboxPlayer/);
  assert.match(markup, /RealPlayer/);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "gb_member_directory");
  assert.equal(rpcCalls[0].args.p_search, "Player");
});
