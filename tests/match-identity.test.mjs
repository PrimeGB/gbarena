import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../lib/matchIdentity.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const identity = {};
new Function("require", "exports", compiled)(createRequire(import.meta.url), identity);

test("roster eligibility uses saved nonempty GTs without claiming verification", () => {
  const players = identity.matchRosterPlayers([
    { user_id: "one", username: "One", account_id: "Saved GT" },
    { user_id: "two", username: "Two", account_id: "typed GT" },
    { user_id: "three", username: null, account_id: null },
    { user_id: "four", username: "Four", account_id: "  " },
  ]);
  assert.deepEqual(players.filter((player) => player.hasGamingId).map((player) => player.id), ["one", "two"]);
  assert.equal(players[0].accountId, "Saved GT");
  assert.equal(players[2].accountId, null);
});

test("match history uses only stored account snapshots and handles missing data", () => {
  const rows = identity.attachMatchAccounts(
    [{ user_id: "one", username_at_match: "Username" }, { user_id: "two", username_at_match: "Other" }, { user_id: null, username_at_match: "Deleted" }],
    [{ user_id: "one", account_id_at_match: "Old GT" }, { user_id: "two", account_id_at_match: null }],
  );
  assert.equal(identity.matchAccountDisplay(rows[0].account_id_at_match), "Old GT");
  assert.equal(identity.matchAccountDisplay(rows[1].account_id_at_match), "Gaming ID unavailable");
  assert.equal(identity.matchAccountDisplay(rows[2].account_id_at_match), "Gaming ID unavailable");
  assert.equal(identity.matchAccountDisplay("  "), "Gaming ID unavailable");
  assert.equal(identity.matchAccountDisplay(identity.attachMatchAccounts([{ user_id: "one" }], [])[0].account_id_at_match), "Gaming ID unavailable");
});

test("restricted identity failures preserve public history without exposing snapshots", async () => {
  for (const fetch of [
    async () => ({ data: [{ user_id: "one", account_id_at_match: "Hidden" }], error: { code: "42501" } }),
    async () => { throw new Error("Network unavailable"); },
  ]) {
    const result = await identity.loadMatchAccountSnapshots(fetch);
    assert.deepEqual(result.identities, []);
    assert.match(result.message, /unavailable/);
    const participants = identity.attachMatchAccounts([{ user_id: "one", username_at_match: "Historical username" }], result.identities);
    assert.equal(participants[0].username_at_match, "Historical username");
    assert.equal(identity.matchAccountDisplay(participants[0].account_id_at_match), "Gaming ID unavailable");
  }
  const denied = await identity.loadMatchAccountSnapshots(async () => ({ data: [], error: null }));
  assert.deepEqual(denied.identities, []);
  const allowed = await identity.loadMatchAccountSnapshots(async () => ({
    data: [{ user_id: "one", account_id_at_match: "Historical ID" }], error: null,
  }));
  assert.equal(allowed.identities[0].account_id_at_match, "Historical ID");
});

test("match interfaces use restricted RPCs instead of public profile gaming IDs", () => {
  const create = readFileSync(new URL("../app/matches/create/page.tsx", import.meta.url), "utf8");
  const finder = readFileSync(new URL("../app/matches/finder/page.tsx", import.meta.url), "utf8");
  const detail = readFileSync(new URL("../app/matches/[matchId]/page.tsx", import.meta.url), "utf8");
  const history = readFileSync(new URL("../app/profile/matches/page.tsx", import.meta.url), "utf8");
  for (const page of [create, finder]) {
    assert.match(page, /rpc\("gb_match_roster_identities"/);
    assert.doesNotMatch(page, /resolveGamingAccountId|gaming_accounts|gt_xbox/);
  }
  assert.match(detail, /rpc\("gb_match_participant_identities"/);
  assert.match(detail, /matchAccountDisplay\(participant\.account_id_at_match\)/);
  assert.match(detail, /matchAccountDisplay\(participant\.account_id_at_match\)\}[\s\S]*?<small>Stored at match · \{participant\.username_at_match\}/);
  assert.match(finder, /rpc\("gb_match_post_roster_identities"/);
  assert.match(detail, /Game invitations are not sent automatically/);
  assert.match(history, /rpc\("gb_match_participant_identities"/);
  assert.match(history, /match\.gamertags\.join/);
  assert.doesNotMatch(history, /Nova Elite|Ghost Ops/);
});
