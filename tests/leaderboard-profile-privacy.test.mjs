import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync("lib/leaderboards.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

test("player boards load without access to private profile columns", async () => {
  const selections = [];
  const query = {
    select(columns) { selections.push(columns); return this; },
    gte() { return this; },
    order() { return this; },
    async limit() {
      return selections.at(-1) === "*"
        ? { data: null, error: { message: "permission denied" } }
        : { data: [{ id: "player", username: "Player", xp: 100 }], error: null };
    },
  };
  const exports = {};
  const mocks = {
    "./supabase": { supabase: { from: () => query } },
    "./competitionConfig": { platformLabel: (value) => value },
  };
  new Function("require", "exports", source)((name) => mocks[name] || require(name), exports);

  assert.equal((await exports.playerBoard()).rows[0].label, "Player");
  assert.equal((await exports.rookieBoard()).rows[0].label, "Player");
});
