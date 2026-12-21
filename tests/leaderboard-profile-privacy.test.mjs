import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync("lib/leaderboards.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
}).outputText;

test("player boards use privacy-safe server results and display player names", async () => {
  const calls = [];
  const movementQueries = [];
  const teams = [
    { id: "team-a", name: "Team A", tag: "TOP", wins: 3, losses: 1, rating_points: 120 },
    { id: "team-b", name: "Team B", tag: null, wins: 2, losses: 2, rating_points: 110 },
  ];
  const movements = [
    { team_id: "team-a", previous_place: 5, current_place: 2, recorded_at: "2026-12-10T00:00:00Z" },
    { team_id: "team-b", previous_place: 1, current_place: 3, recorded_at: "2026-12-11T00:00:00Z" },
  ];
  const supabase = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === "gb_player_xp_leaderboard") {
        return { data: [{ player_id: "player", username: "Player", xp: 100 }], error: null };
      }
      if (name === "gb_player_activity_leaderboard") {
        return { data: [{ player_id: "active-player", username: "ActivePlayer", matches: 3 }], error: null };
      }
      return { data: null, error: { message: "unexpected RPC" } };
    },
    from(table) {
      let rows = table === "teams" ? teams : movements;
      return {
        select() { return this; },
        or() { return this; },
        order(field, options) {
          if (table === "team_match_rank_movement") {
            movementQueries.push({ field, ascending: options.ascending });
            rows = [...rows].sort((a, b) => options.ascending
              ? a.recorded_at.localeCompare(b.recorded_at)
              : b.recorded_at.localeCompare(a.recorded_at));
          }
          return this;
        },
        limit() { return Promise.resolve({ data: rows, error: null }); },
      };
    },
  };
  const exports = {};
  const mocks = {
    "./supabase": { supabase },
    "./competitionConfig": { platformLabel: (value) => value },
    "./gamingAccounts": { gamingCategories: [], gamingGames: [] },
  };
  new Function("require", "exports", source)((name) => mocks[name] || require(name), exports);

  const players = await exports.playerBoard();
  const rookies = await exports.rookieBoard();
  const active = await exports.activeBoard();
  const improved = await exports.improvedBoard();
  const history = await exports.historySeries();
  assert.deepEqual(players.rows, [{
    id: "player", label: "Player", value: 100, sub: "100 XP", href: "/profile?userId=player",
  }]);
  assert.equal(rookies.rows[0].label, "Player");
  assert.equal(active.rows[0].label, "ActivePlayer");
  assert.equal(active.rows[0].href, "/profile?userId=active-player");
  assert.deepEqual(improved.rows, [{
    id: "team-a", label: "[TOP] Team A", value: 3, sub: "Improved 3 places", href: "/teams/team-a",
  }]);
  assert.deepEqual(history.series, [
    { label: "[TOP] Team A · 12-10", value: 3 },
    { label: "Team B · 12-11", value: -2 },
  ]);
  assert.match(history.note, /full match-by-match history is not stored/);
  assert.deepEqual(calls, [
    { name: "gb_player_xp_leaderboard", args: { p_limit: 100, p_recent_days: null } },
    { name: "gb_player_xp_leaderboard", args: { p_limit: 100, p_recent_days: 90 } },
    { name: "gb_player_activity_leaderboard", args: { p_limit: 50 } },
  ]);
  assert.deepEqual(movementQueries, [
    { field: "recorded_at", ascending: false },
    { field: "recorded_at", ascending: true },
  ]);
});

test("game leaderboard resolves category and game labels before limiting results", async () => {
  const queries = [];
  const supabase = {
    from(table) {
      assert.equal(table, "teams");
      const filters = [];
      queries.push(filters);
      return {
        select() { return this; },
        or(value) { filters.push(["or", value]); return this; },
        eq(field, value) { filters.push(["eq", field, value]); return this; },
        in(field, value) { filters.push(["in", field, value]); return this; },
        order(field, options) { filters.push(["order", field, options]); return this; },
        limit(value) {
          filters.push(["limit", value]);
          return Promise.resolve({ data: [{ id: "team", name: "Team", wins: 1, losses: 0, rating_points: 120 }], error: null });
        },
      };
    },
  };
  const exports = {};
  const mocks = {
    "./supabase": { supabase },
    "./competitionConfig": { platformLabel: (value) => value },
    "./gamingAccounts": {
      gamingCategories: [{ value: "call-of-duty", label: "Call of Duty" }],
      gamingGames: [{ value: "modern-warfare-4", label: "Modern Warfare (2019)" }],
    },
  };
  new Function("require", "exports", source)((name) => mocks[name] || require(name), exports);

  assert.equal((await exports.gameBoard("  CALL OF DUTY ")).rows[0].id, "team");
  await exports.gameBoard("Modern Warfare (2019)");
  await exports.gameBoard("unknown-game");
  assert.deepEqual(queries.map((filters) => filters.slice(0, 2)), [
    [["or", "wins.gt.0,losses.gt.0"], ["eq", "category", "call-of-duty"]],
    [["or", "wins.gt.0,losses.gt.0"], ["in", "game", ["modern-warfare-4"]]],
    [["or", "wins.gt.0,losses.gt.0"], ["in", "game", ["unknown-game"]]],
  ]);
  for (const filters of queries) {
    assert.deepEqual(filters.slice(2), [["order", "rating_points", { ascending: false }], ["limit", 500]]);
  }
});
