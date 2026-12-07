import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261206140000_verified_gaming_identities.sql", import.meta.url), "utf8");
const matchMigration = await readFile(new URL("../supabase/migrations/20261111110000_use_profile_platform_ids_for_matches.sql", import.meta.url), "utf8");
const postMigration = await readFile(new URL("../supabase/migrations/20261111211000_multiple_scheduled_matches.sql", import.meta.url), "utf8");
const ownerMigration = await readFile(new URL("../supabase/migrations/20261111200000_fix_team_creation_and_invite_recursion.sql", import.meta.url), "utf8");
const fn = (s, name) => s.slice(s.indexOf(`create or replace function public.${name}(`), s.indexOf("\n$$;", s.indexOf(`create or replace function public.${name}(`)) + 4);
const a = "00000000-0000-0000-0000-000000000001";
const b = "00000000-0000-0000-0000-000000000002";
const c = "00000000-0000-0000-0000-000000000003";
const teamA = "10000000-0000-0000-0000-000000000001";
const teamB = "10000000-0000-0000-0000-000000000002";
const match = "20000000-0000-0000-0000-000000000001";
const oldPost = "20000000-0000-0000-0000-000000000002";
const matchFields = ["game_mode", "best_of", "preset", "perks", "launchers", "killstreaks",
  "field_upgrades", "hardcore", "friendly_fire", "radar", "spectating", "third_person",
  "round_length", "score_limit", "health", "respawn_delay", "bomb_timer", "plant_time",
  "defuse_time", "attachments"];

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema cron;
    create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, username text, gt_xbox text);
    create table public.gaming_accounts(user_id uuid, verified boolean not null default false, verified_by uuid, verified_at timestamptz);
    create table public.teams(id uuid primary key, owner_id uuid, platform text, category text, game text, ladder text);
    create table public.team_members(team_id uuid references public.teams, user_id uuid references public.profiles, role text);
    create table public.match_posts(id uuid primary key, team_id uuid, platform text, category text, game text,
      ladder text, players text, posting_roster uuid[], status text, match_time text, crossplay boolean);
    create table public.matches(id uuid primary key, match_post_id uuid, posting_team_id uuid, accepting_team_id uuid,
      platform text, category text, game text, ladder text, players text, locked_posting_roster uuid[],
      locked_accepting_roster uuid[], status text);
    create table public.match_participants(id uuid default gen_random_uuid(), match_id uuid, team_id uuid,
      team_name_at_match text, user_id uuid, username_at_match text, platform text, category text, game text,
      account_id_at_match text, created_at timestamptz default now());
    alter table public.match_participants enable row level security;
    create policy participants_public on public.match_participants for select to anon, authenticated using (true);
    grant select on public.match_participants to anon, authenticated;
    grant select, insert, update on public.profiles to authenticated;
    grant select, insert, update on public.gaming_accounts to authenticated;
    create function public.has_staff_permission(text) returns boolean language sql stable as $$ select false $$;
    create function public.gb_is_qa_account(text,text) returns boolean language sql immutable as $$ select coalesce(lower($1) like 'qa.%', false) $$;
    create function public.gb_check_team_match_schedule(uuid,text,uuid) returns void language sql as $$ select $$;
    create function public.gb_ladder_platforms(text,text,text) returns text[] language sql as $$ select array['pc','xbox','playstation'] $$;
    create function public.gb_gaming_account_id(uuid,text,text,text) returns text language sql as $$ select 'legacy'::text $$;
    create function public.staff_set_gaming_account_verified(uuid,boolean) returns void language sql as $$ select $$;
    insert into public.profiles values ('${a}', 'alpha', 'legacy-a'), ('${b}', 'bravo', 'legacy-b'), ('${c}', 'charlie', null);
    insert into public.teams values ('${teamA}', '${a}', 'pc', 'cod', 'game', 'ladder'),
      ('${teamB}', '${b}', 'xbox', 'cod', 'game', 'ladder');
    insert into public.team_members values ('${teamA}','${a}','leader'), ('${teamB}','${b}','leader');
    insert into public.gaming_accounts values ('${a}', true, '${c}', now());
    insert into public.match_posts values ('${oldPost}','${teamA}','pc','cod','game','ladder','1v1',array['${a}']::uuid[],'open','tomorrow',true);
    insert into public.match_participants(match_id,team_id,user_id,username_at_match,account_id_at_match)
      values ('${match}','${teamA}','${a}','alpha','historical');
    alter table public.teams add column name text;
    update public.teams set name = 'Team';
    alter table public.match_posts ${matchFields.map((field) => `add column ${field} text`).join(", ")};
    alter table public.matches ${matchFields.map((field) => `add column ${field} text`).join(", ")},
      add column match_time text, add column crossplay text, add column accepted_at timestamptz;
    alter table public.matches alter column id set default gen_random_uuid();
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

test("only service writes trusted links; provider uniqueness and verification constraints", async () => {
  const db = await setup();
  try {
    await identity(db, a);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("insert into public.gaming_identity_links(user_id, provider, status) values ($1,'steam','pending')", [a]), /permission denied/);
    await db.query("select set_config('request.jwt.claim.role', 'service_role', false)");
    await assert.rejects(db.query("insert into public.gaming_identity_links(user_id, provider, status) values ($1,'steam','pending')", [a]), /permission denied/);
    await assert.rejects(db.query("select public.staff_set_gaming_account_verified($1,true)", [a]), /permission denied/);
    await assert.rejects(db.query("update public.gaming_accounts set verified = false where user_id = $1", [a]), /Manual gaming ID verification/);
    await assert.rejects(db.query("insert into public.gaming_accounts values ($1,false,$1,now())", [a]), /Manual gaming ID verification/);
    await db.exec("reset role; set role service_role");
    await assert.rejects(db.query("insert into public.gaming_identity_links(user_id,provider,status) values ($1,'steam','pending')", [a]), /check constraint/);
    await db.query("insert into public.gaming_identity_links(user_id,provider,status,verification_method,verification_expires_at) values ($1,'steam','pending','steam_openid_pending:abc',now()+interval '10 minutes')", [a]);
    await assert.rejects(db.query("update public.gaming_identity_links set verified_account_id='76561198000000001' where user_id=$1", [a]), /check constraint/);
    await db.query("update public.gaming_identity_links set status='failed', verification_method='steam_openid_processing:abc' where user_id=$1", [a]);
    await assert.rejects(db.query("update public.gaming_identity_links set status='verified', verified_account_id='bad', verified_at=now(), verification_method='steam_openid' where user_id=$1", [a]), /check constraint/);
    await assert.rejects(db.query("update public.gaming_identity_links set status='verified', verified_account_id='76561198000000001', verified_at=now(), verification_method='manual' where user_id=$1", [a]), /check constraint/);
    await assert.rejects(db.query("update public.gaming_identity_links set status='verified', verified_account_id='76561198000000001', verified_at=now()+interval '1 day', verification_method='steam_openid' where user_id=$1", [a]), /future/);
    await db.query("update public.gaming_identity_links set status='verified', verified_account_id='76561198000000001', verified_at=now(), verification_method='steam_openid' where user_id=$1", [a]);
    await assert.rejects(db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000001',now(),'steam_openid')", [b]), /duplicate key/);
    await db.query("insert into public.gaming_identity_links values ($1,'xbox','verified','Account-X',now(),'xbox_oauth')", [b]);
    await assert.rejects(db.query("insert into public.gaming_identity_links values ($1,'xbox','verified','account-x',now(),'xbox_oauth')", [c]), /duplicate key/);
    await db.exec("reset role; set role authenticated");
    assert.equal((await db.query("select user_id from public.gaming_identity_links")).rows.length, 1);
    await identity(db, c);
    assert.equal((await db.query("select user_id from public.gaming_identity_links")).rows.length, 0);
  } finally { await db.close(); }
});

test("team membership and matches reject unproven game handles", async () => {
  const db = await setup();
  try {
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'pc','cod','game') as id", [a])).rows[0].id, null);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamA, c]), /verified linked gaming account/);
    await db.query("update public.team_members set role='captain' where team_id=$1 and user_id=$2", [teamA, a]);
    await assert.rejects(db.query("update public.team_members set user_id=$1 where team_id=$2 and user_id=$3", [c, teamA, a]), /verified linked gaming account/);
    await assert.rejects(db.query("update public.team_members set team_id=$1 where team_id=$2 and user_id=$3", [teamB, teamA, a]), /verified linked gaming account/);
    await identity(db, c);
    await db.query("insert into public.teams values ($1,$2,'pc','cod','other','ladder')", [c, c]);
    assert.equal((await db.query("select count(*)::int as n from public.teams where id=$1", [c])).rows[0].n, 1);
    await db.query("delete from public.team_members where team_id=$1 and user_id=$2", [c, c]);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'leader')", [c, c]), /verified linked gaming account/);
    await assert.rejects(db.query("insert into public.match_posts values ($1,$2,'pc','cod','game','ladder','1v1',array[$3]::uuid[],'open','tomorrow',true)", [match, teamA, a]), /gaming ID/);
    await db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000001',now(),'steam_openid'), ($2,'xbox','verified','Xbox-B',now(),'xbox_oauth')", [a, b]);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamA, a]), /verified linked gaming account/);
    await assert.rejects(db.query("update public.team_members set team_id=$1 where team_id=$2 and user_id=$3", [teamB, teamA, a]), /verified linked gaming account/);
    await assert.rejects(db.query("insert into public.match_posts values ($1,$2,'pc','cod','game','ladder','1v1',array[$3]::uuid[],'open','tomorrow',true)", [match, teamA, a]), /gaming ID/);
    await identity(db, b);
    await assert.rejects(db.query("select * from public.accept_match_post($1,$2,array[$3]::uuid[])", [oldPost, teamB, b]), /gaming ID/);
    assert.equal((await db.query("select public.gb_gaming_account_id($1,'xbox','cod','game') as id", [b])).rows[0].id, null);
    await db.query("update public.teams set platform='playstation' where id=$1", [teamB]);
    await db.query("update public.match_posts set status='accepted' where id=$1", [oldPost]);
    await assert.rejects(db.query("insert into public.matches values ($1,$2,$3,$4,'pc','cod','game','ladder','1v1',array[$5]::uuid[],array[$6]::uuid[],'upcoming')", [c, oldPost, teamA, teamB, a, b]), /gaming ID/);
    await db.query("update public.gaming_identity_links set status='expired',verified_account_id=null,verified_at=null where user_id=$1 and provider='xbox'", [b]);
    await assert.rejects(db.query("insert into public.matches values ($1,$2,$3,$4,'pc','cod','game','ladder','1v1',array[$5]::uuid[],array[$6]::uuid[],'upcoming')", [c, oldPost, teamA, teamB, a, b]), /gaming ID/);
    await db.query("insert into public.gaming_identity_links values ($1,'xbox','verified','Xbox-A',now(),'xbox_oauth')", [a]);
    await assert.rejects(db.query("update public.team_members set team_id=$1 where team_id=$2 and user_id=$3", [teamB, teamA, a]), /verified linked gaming account/);
    assert.equal((await db.query("select team_id from public.team_members where user_id=$1", [a])).rows[0].team_id, teamA);
  } finally { await db.close(); }
});

test("roster preferences, selector authorization and match snapshot privacy", async () => {
  const db = await setup();
  try {
    await db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000001',now(),'steam_openid')", [a]);
    await db.exec("set role anon");
    let roster = await db.query("select * from public.gb_team_roster_identities($1)", [teamA]);
    assert.deepEqual(roster.rows[0], { user_id: a, display_name: "alpha", has_verified_identity: false });
    await assert.rejects(db.query("select account_id_at_match from public.match_participants"), /permission denied/);
    await assert.rejects(db.query("select public.gb_gaming_account_id($1,'pc','cod','game')", [a]), /permission denied/);
    await assert.rejects(db.query("select * from public.gb_match_roster_identities($1,'pc','cod','game')", [teamA]), /permission denied/);
    await assert.rejects(db.query("select * from public.gb_match_participant_identities($1)", [match]), /permission denied/);
    await db.exec("reset role");
    await assert.rejects(db.query("update public.profiles set identity_display_preference='gamertag' where id=$1", [a]), /verified gamertag/);
    await assert.rejects(db.query("update public.profiles set identity_display_preference='other' where id=$1", [a]), /check constraint/);
    await db.exec("set role anon");
    roster = await db.query("select * from public.gb_team_roster_identities($1)", [teamA]);
    assert.equal(roster.rows[0].display_name, "alpha");
    const bulk = await db.query("select * from public.gb_team_rosters_identities(array[$1,$2,$1]::uuid[]) order by team_id", [teamA, teamB]);
    assert.deepEqual(bulk.rows, [
      { team_id: teamA, user_id: a, display_name: "alpha", has_verified_identity: false },
      { team_id: teamB, user_id: b, display_name: "bravo", has_verified_identity: false },
    ]);
    assert.equal((await db.query("select * from public.gb_team_rosters_identities('{}'::uuid[])")).rows.length, 0);
    await assert.rejects(db.query("select * from public.gb_team_rosters_identities(array_fill($1::uuid, array[101]))", [teamA]), /at most 100/);
    await assert.rejects(db.query("select * from public.gb_team_rosters_identities(null)"), /at most 100/);
    await db.exec("reset role");
    await db.query("update public.profiles set username='qa.test' where id=$1", [b]);
    await db.exec("set role anon");
    assert.equal((await db.query("select * from public.gb_team_roster_identities($1)", [teamB])).rows.length, 0);
    assert.equal((await db.query("select * from public.gb_team_rosters_identities(array[$1]::uuid[])", [teamB])).rows.length, 0);
    await db.exec("reset role");
    await db.query("update public.profiles set username='bravo' where id=$1", [b]);
    await db.exec("set role authenticated");
    await identity(db, c);
    await assert.rejects(db.query("select public.gb_gaming_account_id($1,'pc','cod','game')", [a]), /permission denied/);
    assert.equal((await db.query("select * from public.gb_match_roster_identities($1,'pc','cod','game')", [teamA])).rows.length, 0);
    assert.equal((await db.query("select * from public.gb_match_participant_identities($1)", [match])).rows.length, 0);
    await identity(db, b);
    assert.deepEqual((await db.query("select * from public.gb_match_roster_identities($1,'xbox','cod','game')", [teamB])).rows[0], { user_id: b, username: "bravo", is_verified: false, verified_account_id: null });
    assert.equal((await db.query("select * from public.gb_match_roster_identities($1,'pc','cod','game')", [teamA])).rows.length, 0);
    await identity(db, a);
    assert.deepEqual((await db.query("select * from public.gb_match_roster_identities($1,'pc','cod','game')", [teamA])).rows[0], { user_id: a, username: "alpha", is_verified: false, verified_account_id: null });
    assert.equal((await db.query("select * from public.gb_match_roster_identities($1,'xbox','cod','game')", [teamA])).rows.length, 0);
    assert.equal((await db.query("select * from public.gb_match_participant_identities($1)", [match])).rows[0].account_id_at_match, null);
    await assert.rejects(db.query("select * from public.match_participants"), /permission denied/);
  } finally { await db.close(); }
});

test("pending challenges and time-limited verified links expire", async () => {
  const db = await setup();
  try {
    await db.query(`insert into public.gaming_identity_links
      (user_id, provider, status, verified_account_id, verified_at, verification_method, verification_expires_at)
      values ($1,'steam','pending',null,null,'steam_openid_pending:old',now()-interval '1 minute'),
             ($2,'steam','pending',null,null,'steam_openid_pending:new',now()+interval '1 minute'),
             ($3,'steam','verified','76561198000000003',now(),'steam_openid',now()-interval '1 minute')`, [a, b, c]);
    await identity(db, a);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select public.gb_expire_gaming_identity_links()"), /permission denied/);
    await db.exec("reset role; set role service_role");
    assert.equal((await db.query("select public.gb_expire_gaming_identity_links() as n")).rows[0].n, 2);
    assert.equal((await db.query("select public.gb_expire_gaming_identity_links() as n")).rows[0].n, 0);
    assert.deepEqual((await db.query("select user_id,status from public.gaming_identity_links order by user_id")).rows, [
      { user_id: a, status: "expired" }, { user_id: b, status: "pending" }, { user_id: c, status: "expired" },
    ]);
    assert.equal((await db.query("select verified_account_id from public.gaming_identity_links where user_id=$1", [c])).rows[0].verified_account_id, null);
  } finally { await db.close(); }
});

test("gamertag preference is enforced server-side and falls back after verification is lost", async () => {
  const db = await setup();
  try {
    await identity(db, a);
    await assert.rejects(db.query("update public.profiles set identity_display_preference='gamertag' where id=$1", [a]), /verified gamertag/);
    // Simulate a future game-specific provider; Steam ownership alone is not a game handle.
    await db.exec(`create or replace function public.gb_verified_roster_gamertag(uuid,text,text,text)
      returns text language sql stable security definer as $$
        select case when exists (select 1 from public.gaming_identity_links
          where user_id=$1 and provider='steam' and status='verified'
          and (verification_expires_at is null or verification_expires_at > now()))
          then 'verified game handle' else null end
      $$;`);
    await db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000001',now(),'steam_openid',null)", [a]);
    await db.exec("set role authenticated");
    assert.equal((await db.query("select public.gb_my_verified_roster_gamertag_available() as available")).rows[0].available, true);
    await db.query("update public.profiles set identity_display_preference='gamertag' where id=$1", [a]);
    await db.exec("reset role; set role anon");
    assert.equal((await db.query("select display_name from public.gb_team_roster_identities($1)", [teamA])).rows[0].display_name, "verified game handle");
    await db.exec("reset role");
    await db.query("update public.gaming_identity_links set status='expired',verified_account_id=null,verified_at=null where user_id=$1", [a]);
    await db.exec("set role anon");
    assert.equal((await db.query("select display_name from public.gb_team_roster_identities($1)", [teamA])).rows[0].display_name, "alpha");
    await db.exec("reset role");
    await db.query("update public.profiles set identity_display_preference='username' where id=$1", [a]);
    await assert.rejects(db.query("update public.profiles set identity_display_preference='gamertag' where id=$1", [a]), /verified gamertag/);
  } finally { await db.close(); }
});

test("Steam identity supports Counter-Strike matches without enabling unsupported platforms", async () => {
  const db = await setup();
  try {
    await db.query("update public.teams set category='tactical-shooters',game='counter-strike-2' where id=$1", [teamA]);
    await db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000001',now(),'steam_openid',null),($2,'steam','verified','76561198000000003',now(),'steam_openid',null)", [a, c]);
    assert.equal((await db.query("select public.gb_verified_platform_account($1,'pc','tactical-shooters','counter-strike-2') as id", [a])).rows[0].id, "76561198000000001");
    assert.equal((await db.query("select public.gb_verified_platform_account($1,'xbox','tactical-shooters','counter-strike-2') as id", [a])).rows[0].id, null);
    assert.equal((await db.query("select public.gb_verified_platform_account($1,'playstation','tactical-shooters','counter-strike-2') as id", [a])).rows[0].id, null);
    await db.query("insert into public.teams values ($1,$2,'pc','tactical-shooters','counter-strike-2','ladder','Team C')", [c, c]);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamB, c]), /verified linked gaming account/);
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamA, b]), /verified linked gaming account/);
    await db.query("insert into public.team_members values ($1,$2,'member')", [teamA, c]);
    await db.query("insert into public.match_posts(id,team_id,platform,category,game,ladder,players,posting_roster,status,match_time,crossplay) values ($1,$2,'pc','tactical-shooters','counter-strike-2','ladder','1v1',array[$3]::uuid[],'open','tomorrow',false)", [match, teamA, a]);
    await identity(db, c);
    await db.query("update public.gaming_identity_links set status='expired',verified_account_id=null,verified_at=null where user_id=$1", [c]);
    await assert.rejects(db.query("select * from public.accept_match_post($1,$2,array[$2]::uuid[])", [match, c]), /gaming ID/);
    await db.query("update public.gaming_identity_links set status='verified',verified_account_id='76561198000000003',verified_at=now() where user_id=$1", [c]);
    const accepted = await db.query("select * from public.accept_match_post($1,$2,array[$2]::uuid[])", [match, c]);
    const matchId = accepted.rows[0].match_id;
    const snapshots = await db.query("select user_id,account_id_at_match,identity_verified_at_match from public.match_participants where match_id=$1 order by user_id", [matchId]);
    assert.deepEqual(snapshots.rows, [
      { user_id: a, account_id_at_match: "76561198000000001", identity_verified_at_match: true },
      { user_id: c, account_id_at_match: "76561198000000003", identity_verified_at_match: true },
    ]);
    const displayed = await db.query("select * from public.gb_match_participant_identities($1) order by user_id", [matchId]);
    assert.deepEqual(displayed.rows, snapshots.rows.map(({ user_id, account_id_at_match }) => ({ user_id, account_id_at_match })));
    assert.equal((await db.query("select account_id_at_match from public.match_participants where match_id=$1", [match])).rows[0].account_id_at_match, "historical");
  } finally { await db.close(); }
});

test("game capabilities are scoped and never claim automatic invitations", async () => {
  const db = await setup();
  try {
    for (const [platform, category, game, available] of [
      ["pc", "tactical-shooters", "counter-strike-2", true],
      ["pc", "call-of-duty", "black-ops-6", false],
      ["xbox", "call-of-duty", "black-ops-6", false],
      ["playstation", "tactical-shooters", "counter-strike-2", false],
      ["pc", "unknown", "unknown", false],
    ]) {
      const { rows } = await db.query("select * from public.gb_game_identity_capabilities($1,$2,$3)", [platform, category, game]);
      assert.equal(rows[0].ownership_available, available);
      assert.equal(rows[0].automatic_invitations, false);
      assert.equal(rows[0].invite_handle_provider, false);
    }
  } finally { await db.close(); }
});

test("a pending team invitation cannot bypass identity verification", async () => {
  const db = await setup();
  try {
    await db.query("update public.teams set category='tactical-shooters',game='counter-strike-2' where id=$1", [teamA]);
    await db.exec(`
      create table public.team_invites(team_id uuid,user_id uuid,status text);
      ${fn(ownerMigration, "gb_has_pending_team_invite")}
      grant execute on function public.gb_has_pending_team_invite(uuid) to authenticated;
      alter table public.team_members enable row level security;
      create policy invited on public.team_members for insert to authenticated with check (
        user_id=auth.uid() and role='member' and public.gb_has_pending_team_invite(team_id)
      );
      grant insert on public.team_members to authenticated;
    `);
    await db.query("insert into public.team_invites values ($1,$2,'pending')", [teamA, b]);
    await identity(db, b);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("insert into public.team_members values ($1,$2,'member')", [teamA, b]), /verified linked gaming account/);
    await db.exec("reset role");
    await db.query("insert into public.gaming_identity_links values ($1,'steam','verified','76561198000000002',now(),'steam_openid',null)", [b]);
    await db.exec("set role authenticated");
    await db.query("insert into public.team_members values ($1,$2,'member')", [teamA, b]);
  } finally { await db.close(); }
});
