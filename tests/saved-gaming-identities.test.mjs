import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261206140000_roster_display_preference.sql", import.meta.url), "utf8");
const matchMigration = await readFile(new URL("../supabase/migrations/20261111110000_use_profile_platform_ids_for_matches.sql", import.meta.url), "utf8");
const postMigration = await readFile(new URL("../supabase/migrations/20261111211000_multiple_scheduled_matches.sql", import.meta.url), "utf8");
const ownerMigration = await readFile(new URL("../supabase/migrations/20261111200000_fix_team_creation_and_invite_recursion.sql", import.meta.url), "utf8");
const ladderMigration = await readFile(new URL("../supabase/migrations/20261215191000_require_linked_ladder_gaming_id.sql", import.meta.url), "utf8");
const fn = (s, name) => s.slice(s.indexOf(`create or replace function public.${name}(`), s.indexOf("\n$$;", s.indexOf(`create or replace function public.${name}(`)) + 4);
const a = "00000000-0000-0000-0000-000000000001";
const b = "00000000-0000-0000-0000-000000000002";
const c = "00000000-0000-0000-0000-000000000003";
const teamA = "10000000-0000-0000-0000-000000000001";
const teamB = "10000000-0000-0000-0000-000000000002";
const post = "20000000-0000-0000-0000-000000000001";
const historicalMatch = "20000000-0000-0000-0000-000000000002";
const fields = ["game_mode", "best_of", "preset", "perks", "launchers", "killstreaks",
  "field_upgrades", "hardcore", "friendly_fire", "radar", "spectating", "third_person",
  "round_length", "score_limit", "health", "respawn_delay", "bomb_timer", "plant_time",
  "defuse_time", "attachments"];

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create table public.profiles(id uuid primary key, username text, gt_xbox text, xbox_gt text,
      gt_playstation text, psn_gt text, gt_nintendo text, nintendo_gt text, gt_pc text, pc_gt text);
    create table public.gaming_accounts(user_id uuid, platform text, category text, game text,
      account_id text, updated_at timestamptz, created_at timestamptz);
    create table public.teams(id uuid primary key, owner_id uuid, platform text, category text, game text, ladder text, name text);
    create table public.team_members(team_id uuid references public.teams, user_id uuid references public.profiles, role text);
    create table public.match_posts(id uuid primary key, team_id uuid, platform text, category text, game text,
      ladder text, players text, posting_roster uuid[], status text, match_time text, crossplay boolean);
    create table public.matches(id uuid primary key default gen_random_uuid(), match_post_id uuid, posting_team_id uuid,
      accepting_team_id uuid, platform text, category text, game text, ladder text, players text, locked_posting_roster uuid[],
      locked_accepting_roster uuid[], status text);
    create table public.match_participants(id uuid default gen_random_uuid(), match_id uuid, team_id uuid,
      team_name_at_match text, user_id uuid, username_at_match text, platform text, category text, game text,
      account_id_at_match text, created_at timestamptz default now());
    grant select on public.match_participants to anon, authenticated;
    create function public.has_staff_permission(text) returns boolean language sql stable as $$ select false $$;
    create function public.gb_is_qa_account(text,text) returns boolean language sql immutable as $$ select coalesce(lower($1) like 'qa.%', false) $$;
    create function public.gb_check_team_match_schedule(uuid,text,uuid) returns void language sql as $$ select $$;
    create function public.gb_ladder_platforms(text,text,text) returns text[] language sql as $$ select array['pc','xbox','playstation'] $$;
    create function public.gb_gaming_account_id(uuid,text,text,text) returns text language sql as $$ select null::text $$;
    insert into public.profiles(id, username, gt_pc, gt_xbox) values
      ('${a}', 'alpha', 'Alpha GT', null), ('${b}', 'bravo', null, 'Bravo GT'), ('${c}', 'charlie', null, null);
    insert into public.teams values ('${teamA}', '${a}', 'pc', 'cod', 'game', 'ladder', 'A'),
      ('${teamB}', '${b}', 'xbox', 'cod', 'game', 'ladder', 'B');
    insert into public.team_members values ('${teamA}','${a}','leader'), ('${teamA}','${c}','member'), ('${teamB}','${b}','leader');
    alter table public.match_posts ${fields.map((field) => `add column ${field} text`).join(", ")};
    alter table public.matches ${fields.map((field) => `add column ${field} text`).join(", ")},
      add column match_time text, add column crossplay text, add column accepted_at timestamptz;
    insert into public.matches(id,posting_team_id,accepting_team_id,platform,category,game,ladder,status)
      values ('${historicalMatch}','${teamA}','${teamB}','pc','cod','game','ladder','completed');
    insert into public.match_participants(match_id,team_id,user_id,username_at_match,platform,account_id_at_match)
      values ('${historicalMatch}','${teamA}','${a}','alpha','pc','Historical GT'),
        ('${historicalMatch}','${teamB}','${b}','bravo','pc','76561198000000001');
    ${fn(postMigration, "enforce_match_post_roster")}
    ${fn(matchMigration, "capture_match_rosters")}
    ${fn(matchMigration, "capture_match_participants")}
    ${fn(postMigration, "accept_match_post")}
    create trigger post_roster before insert or update on public.match_posts for each row execute function public.enforce_match_post_roster();
    create trigger match_rosters before insert or update on public.matches for each row execute function public.capture_match_rosters();
    create trigger match_participant_capture after insert on public.matches for each row execute function public.capture_match_participants();
    ${fn(ownerMigration, "gb_add_team_owner_to_roster")}
    create trigger owner_roster after insert on public.teams for each row execute function public.gb_add_team_owner_to_roster();
    ${migration}
  `);
  return db;
}

async function identity(db, id) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

test("team creation and membership do not depend on verification or an invite provider", async () => {
  const db = await setup();
  try {
    await db.query("insert into public.teams values ($1,$2,'playstation','cod','game','ladder','C')", [c, c]);
    assert.equal((await db.query("select count(*)::int as n from public.team_members where team_id=$1", [c])).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from public.team_members where team_id=$1", [teamA])).rows[0].n, 2);
  } finally { await db.close(); }
});

test("joining a ladder requires a saved ID for the team's system and game", async () => {
  const db = await setup();
  try {
    await db.exec(ladderMigration);
    await assert.rejects(db.query("insert into public.teams values ($1,$2,'playstation','cod','game','ladder','C')", [c, c]), /linked gaming ID/);
    assert.equal((await db.query("select count(*)::int as n from public.teams where id=$1", [c])).rows[0].n, 0);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamB, c]), /linked gaming ID/);
    await db.query("update public.profiles set gt_pc='Charlie PC' where id=$1", [c]);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamB, c]), /linked gaming ID/);
    await db.query("insert into public.gaming_accounts values ($1,'xbox','cod','game','Charlie Xbox',now(),now())", [c]);
    await db.query("insert into public.team_members values ($1,$2,'member')", [teamB, c]);
    await assert.rejects(db.query("update public.teams set platform='playstation' where id=$1", [teamB]), /linked gaming ID/);
    await db.query("update public.profiles set gt_playstation='Charlie PS' where id=$1", [c]);
    await db.query("insert into public.teams values ($1,$2,'playstation','cod','game','ladder','C')", [c, c]);
    assert.equal((await db.query("select count(*)::int as n from public.team_members where team_id=$1", [c])).rows[0].n, 1);
    await db.query("update public.team_members set role='captain' where team_id=$1 and user_id=$2", [teamA, a]);
  } finally { await db.close(); }
});

test("each public roster applies its own preference without exposing a hidden GT", async () => {
  const db = await setup();
  try {
    await db.query("update public.profiles set gt_pc='Charlie GT', identity_display_preference='gamertag' where id=$1", [c]);
    await db.exec("set role anon");
    const roster = (await db.query("select * from public.gb_team_roster_identities($1) order by user_id", [teamA])).rows;
    assert.deepEqual(roster.map((row) => row.display_name), ["alpha", "Charlie GT"]);
    assert.ok(!JSON.stringify(roster).includes("Alpha GT"));
    await assert.rejects(db.query("select public.gb_gaming_account_id($1,'pc','cod','game')", [a]), /permission denied/);
    await db.exec("reset role");
    await db.query("update public.profiles set identity_display_preference='gamertag' where id=$1", [a]);
    assert.deepEqual((await db.query("select display_name from public.gb_team_roster_identities($1) order by user_id", [teamA])).rows,
      [{ display_name: "Alpha GT" }, { display_name: "Charlie GT" }]);
    await db.query("update public.profiles set gt_pc=null where id=$1", [c]);
    assert.equal((await db.query("select display_name from public.gb_team_roster_identities($1) where user_id=$2", [teamA, c])).rows[0].display_name, "charlie");
  } finally { await db.close(); }
});

test("saved GTs work in real match triggers, challenge lookup and both accepted sides", async () => {
  const db = await setup();
  try {
    await assert.rejects(db.query("insert into public.match_posts(id,team_id,platform,category,game,ladder,players,posting_roster,status,match_time,crossplay) values ($1,$2,'pc','cod','game','ladder','1v1',array[$3]::uuid[],'open','tomorrow',true)", [post, teamA, c]), /gaming ID/);
    await db.query("insert into public.match_posts(id,team_id,platform,category,game,ladder,players,posting_roster,status,match_time,crossplay) values ($1,$2,'pc','cod','game','ladder','1v1',array[$3]::uuid[],'open','tomorrow',true)", [post, teamA, a]);
    await identity(db, b);
    await db.exec("set role authenticated");
    assert.equal((await db.query("select account_id from public.gb_match_post_roster_identities($1,$2)", [post, teamB])).rows[0].account_id, "Alpha GT");
    assert.deepEqual((await db.query("select account_id from public.gb_match_roster_identities($1,'xbox','cod','game')", [teamB])).rows, [{ account_id: "Bravo GT" }]);
    await identity(db, c);
    assert.deepEqual((await db.query("select * from public.gb_match_post_roster_identities($1,$2)", [post, teamB])).rows, []);
    await identity(db, b);
    const result = await db.query("select * from public.accept_match_post($1,$2,array[$3]::uuid[])", [post, teamB, b]);
    const match = result.rows[0].match_id;
    assert.deepEqual((await db.query("select account_id_at_match from public.gb_match_participant_identities($1) order by user_id", [match])).rows,
      [{ account_id_at_match: "Alpha GT" }, { account_id_at_match: "Bravo GT" }]);
    await identity(db, a);
    assert.equal((await db.query("select * from public.gb_match_participant_identities($1)", [match])).rows.length, 2);
    await identity(db, c);
    assert.equal((await db.query("select * from public.gb_match_participant_identities($1)", [match])).rows.length, 2);
    await assert.rejects(db.query("select account_id_at_match from public.match_participants"), /permission denied/);
  } finally { await db.close(); }
});

test("numeric Steam identifiers are not substituted for playable GTs", async () => {
  const db = await setup();
  try {
    await db.query("update public.profiles set gt_pc='76561198000000001' where id=$1", [a]);
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'pc','cod','game') as id", [a])).rows[0].id, null);
    await db.query("insert into public.gaming_accounts values ($1,'pc','cod','game','Playable Name',now(),now())", [a]);
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'pc','cod','game') as id", [a])).rows[0].id, "Playable Name");
  } finally { await db.close(); }
});

test("game-specific IDs take precedence over a platform-wide GT only for that game", async () => {
  const db = await setup();
  try {
    await db.query("insert into public.gaming_accounts values ($1,'pc','cod','game','Game GT',now(),now())", [a]);
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'pc','cod','game') as id", [a])).rows[0].id, "Game GT");
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'pc','cod','other') as id", [a])).rows[0].id, "Alpha GT");
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'xbox','cod','game') as id", [a])).rows[0].id, null);
  } finally { await db.close(); }
});

test("existing teams, accounts and historical match records survive the migration", async () => {
  const db = await setup();
  try {
    assert.equal((await db.query("select count(*)::int as n from public.teams")).rows[0].n, 2);
    assert.equal((await db.query("select gt_pc from public.profiles where id=$1", [a])).rows[0].gt_pc, "Alpha GT");
    assert.equal((await db.query("select account_id_at_match from public.match_participants where match_id=$1 and user_id=$2", [historicalMatch, b])).rows[0].account_id_at_match, "76561198000000001");
    await identity(db, a);
    await db.exec("set role authenticated");
    assert.deepEqual((await db.query("select account_id_at_match from public.gb_match_participant_identities($1) order by user_id", [historicalMatch])).rows,
      [{ account_id_at_match: "Historical GT" }, { account_id_at_match: null }]);
  } finally { await db.close(); }
});
