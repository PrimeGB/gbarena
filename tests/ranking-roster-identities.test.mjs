import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const pages = [
  "../app/ladders/[platform]/[category]/[game]/[ladder]/rankings/page.tsx",
  "../app/ladders/[platform]/battlefield/[game]/[ladder]/rankings/page.tsx",
  "../app/ladders/xbox/call-of-duty/[game]/[ladder]/rankings/page.tsx",
];

function loadRosterLoader(supabase) {
  const source = readFileSync(new URL("../lib/teamRosterIdentities.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => {
    assert.equal(name, "./supabase");
    return { supabase };
  }, exports);
  return exports.loadTeamRosterIdentities;
}

function mockRpc(respond, calls) {
  return {
    rpc(name, args, options) {
      const call = { name, args, options, orders: [] };
      calls.push(call);
      return {
        order(column) { call.orders.push(column); return this; },
        async range(start, end) {
          call.range = [start, end];
          return respond(args.p_team_ids, start, end);
        },
      };
    },
  };
}

test("bulk RPC groups preferred display names, including unverified and empty rosters", async () => {
  const calls = [];
  const rows = [
    { team_id: "first", user_id: "one", display_name: "PreferredUsername", has_verified_identity: true },
    { team_id: "first", user_id: "two", display_name: "VerifiedTag", has_verified_identity: true },
    { team_id: "second", user_id: "three", display_name: "UnverifiedPlayer", has_verified_identity: false },
  ];
  const load = loadRosterLoader(mockRpc(() => ({ data: rows, error: null, count: rows.length }), calls));

  assert.deepEqual(await load(["first", "second", "empty"]), {
    first: [
      { user_id: "one", display_name: "PreferredUsername", has_verified_identity: true },
      { user_id: "two", display_name: "VerifiedTag", has_verified_identity: true },
    ],
    second: [{ user_id: "three", display_name: "UnverifiedPlayer", has_verified_identity: false }],
    empty: [],
  });
  assert.deepEqual(calls, [{
    name: "gb_team_rosters_identities",
    args: { p_team_ids: ["first", "second", "empty"] },
    options: { count: "exact" },
    orders: ["team_id", "user_id"],
    range: [0, 999],
  }]);
  assert.deepEqual(await load([]), {});
  assert.equal(calls.length, 1);
});

test("roster errors and incomplete results are never accepted", async () => {
  for (const [response, expected] of [
    [{ data: null, error: { message: "RPC unavailable" }, count: null }, /RPC unavailable/],
    [{ data: [], error: null, count: 1 }, /Incomplete/],
    [{ data: [], error: null, count: null }, /Incomplete/],
    [{ data: null, error: null, count: 0 }, /Incomplete/],
    [{ data: [{ team_id: "other" }], error: null, count: 1 }, /Unexpected team/],
  ]) {
    const load = loadRosterLoader(mockRpc(() => response, []));
    await assert.rejects(load(["first"]), expected);
  }
});

test("chunks team IDs and pages through server-limited results", async () => {
  const calls = [];
  const ids = Array.from({ length: 201 }, (_, index) => `team-${index}`);
  const load = loadRosterLoader(mockRpc((batch, start) => {
    const rows = batch.map((team_id) => ({
      team_id, user_id: `user-${team_id}`, display_name: `name-${team_id}`, has_verified_identity: true,
    }));
    return { data: rows.slice(start, start + 40), count: rows.length, error: null };
  }, calls));
  const rosters = await load([...ids, ids[0]]);
  assert.deepEqual(Object.keys(rosters), ids);
  assert.equal(rosters["team-100"][0].display_name, "name-team-100");
  assert.equal(rosters["team-200"][0].display_name, "name-team-200");
  assert.deepEqual(calls.map(({ args, range }) => [args.p_team_ids.length, range[0]]), [
    [100, 0], [100, 40], [100, 80], [100, 0], [100, 40], [100, 80], [1, 0],
  ]);
});

test("later page or chunk errors and changing counts fail the entire load", async () => {
  const ids = Array.from({ length: 101 }, (_, index) => `team-${index}`);
  const rows = [{ team_id: ids[0], user_id: "one", display_name: "one", has_verified_identity: true }];
  for (const respond of [
    (batch, start) => start === 0
      ? { data: rows, count: 2, error: null }
      : { data: [], count: 1, error: null },
    (batch) => batch.length === 100
      ? { data: rows, count: 1, error: null }
      : { data: null, count: null, error: { message: "Later chunk failed" } },
    (batch, start) => start === 0
      ? { data: rows, count: 2, error: null }
      : { data: rows, count: 2, error: null },
  ]) {
    await assert.rejects(loadRosterLoader(mockRpc(respond, []))(ids));
  }
});

for (const page of pages) {
  test(`${page} renders only preference-respecting identities and reports errors`, () => {
    const source = readFileSync(new URL(page, import.meta.url), "utf8");
    assert.match(source, /loadTeamRosterIdentities\(/);
    assert.match(source, /\{member\.display_name\}/);
    assert.doesNotMatch(source, /member\.(?:username|accountId|account_id)/);
    assert.doesNotMatch(source, /(?:gaming_accounts|account_id|\.from\("profiles"\))/);
    assert.match(source, /Team roster identities could not be loaded:/);
  });
}
