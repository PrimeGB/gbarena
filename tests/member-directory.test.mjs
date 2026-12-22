import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261222100000_member_directory_privacy_and_filters.sql", import.meta.url), "utf8");

test("directory respects privacy, combined filters, ordering and pagination", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table profiles (
        id uuid primary key, username text, country text, location text, avatar_url text,
        created_at timestamptz, stats_public boolean, suspended boolean, is_qa_account boolean
      );
      create table profile_list_visibility (user_id uuid, teams boolean);
      create table team_members (user_id uuid);
      create table teams (owner_id uuid);
      create table matches (
        id integer, completed_at timestamptz, finalized boolean, winning_team_id uuid,
        status text, winning_user_ids uuid[], losing_user_ids uuid[]
      );
      create table gaming_accounts (user_id uuid, platform text, game text, account_id text);
      create table public_identities (user_id uuid, platform text, display_name text, is_gamertag boolean);
      create function gb_public_profile_identity(p_user_id uuid)
      returns table(platform text, display_name text, is_gamertag boolean)
      language sql stable as $$
        select i.platform, i.display_name, i.is_gamertag from public_identities i where i.user_id = p_user_id
      $$;
      insert into profiles values
        ('00000000-0000-0000-0000-000000000001', 'Alpha', null, null, null, now() - interval '3 days', true, false, false),
        ('00000000-0000-0000-0000-000000000002', 'Beta', null, null, null, now() - interval '2 days', true, false, false),
        ('00000000-0000-0000-0000-000000000003', 'HiddenTeam', null, null, null, now(), false, false, false),
        ('00000000-0000-0000-0000-000000000004', 'QAEmail', null, null, null, now(), true, false, true),
        ('00000000-0000-0000-0000-000000000005', 'qa.fixture', null, null, null, now(), true, false, true);
      insert into team_members values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000003');
      insert into profile_list_visibility values ('00000000-0000-0000-0000-000000000003', false);
      insert into gaming_accounts values
        ('00000000-0000-0000-0000-000000000001', 'xbox', 'game-a', 'public-alpha'),
        ('00000000-0000-0000-0000-000000000001', 'pc', 'game-b', 'private-alpha'),
        ('00000000-0000-0000-0000-000000000002', 'xbox', 'game-b', 'private-beta');
      insert into public_identities values
        ('00000000-0000-0000-0000-000000000001', 'xbox', 'public-alpha', true),
        ('00000000-0000-0000-0000-000000000002', null, 'Beta', false);
      insert into matches values
        (1, now() - interval '1 day', true, '00000000-0000-0000-0000-000000000001', 'completed',
         array['00000000-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-000000000001'::uuid],
         array['00000000-0000-0000-0000-000000000002'::uuid]),
        (2, now(), false, '00000000-0000-0000-0000-000000000001', 'completed',
         array['00000000-0000-0000-0000-000000000002'::uuid], array[]::uuid[]);
    `);
    await db.exec(migration);
    const directory = async (args = "") => (await db.query(`select gb_member_directory(${args}) as result`)).rows[0].result;
    const all = await directory("p_sort => 'username'");
    assert.deepEqual(all.players.map((p) => p.username), ["Alpha", "Beta", "HiddenTeam"]);
    assert.equal(all.players[0].wins, 1);
    assert.equal(all.players[1].losses, 1);
    assert.equal(all.players[2].xp, null);
    assert.equal(all.players[2].has_team, null);
    assert.deepEqual((await directory("p_team => 'with'")).players.map((p) => p.username), ["Alpha"]);
    assert.deepEqual((await directory("p_team => 'without'")).players.map((p) => p.username), ["Beta"]);
    assert.deepEqual((await directory("p_game => 'game-a', p_platform => 'xbox'")).players.map((p) => p.username), ["Alpha"]);
    assert.equal((await directory("p_game => 'game-b', p_platform => 'xbox'")).total, 0);
    assert.equal((await directory("p_game => 'game-b', p_platform => 'pc'")).total, 0);
    assert.equal((await directory("p_search => '%'")).total, 0);
    assert.equal((await directory("p_rank => 'rookie', p_active => '7'")).total, 2);
    const last = await directory("p_sort => 'username', p_page => 2147483647, p_page_size => 2");
    assert.equal(last.page, 2);
    assert.deepEqual(last.players.map((p) => p.username), ["HiddenTeam"]);
    await assert.rejects(directory("p_rank => 'invalid'"), /Invalid rank filter/);
  } finally {
    await db.close();
  }
});
