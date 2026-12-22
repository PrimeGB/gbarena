import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261222102000_creator_directory_privacy.sql", import.meta.url), "utf8");

test("creator directory excludes QA and suspended accounts while preserving private own access", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table profiles (id uuid primary key, username text, is_qa_account boolean, suspended boolean);
      create table ambassadors (
        user_id uuid primary key, tier text, slug text, tagline text default '', blurb text default '',
        twitch text default '', youtube text default '', tiktok text default '', kick text default '',
        instagram text default '', discord text default '', featured boolean default false,
        live boolean default false, active boolean default true, created_at timestamptz default now()
      );
      create table player_streams (user_id uuid, twitch text, youtube text, tiktok text, kick text);
      create table community_referrals (referrer_id uuid, invited_user_id uuid);
      create function gb_is_qualified_referral(uuid) returns boolean language sql as $$ select true $$;
      insert into profiles values
        ('00000000-0000-0000-0000-000000000001', 'Real', false, false),
        ('00000000-0000-0000-0000-000000000002', 'MailinatorUser', true, false),
        ('00000000-0000-0000-0000-000000000003', 'qa.fixture', true, false),
        ('00000000-0000-0000-0000-000000000004', 'Suspended', false, true);
      insert into ambassadors (user_id, tier, slug)
      select id, 'affiliate', lower(username) from profiles;
      insert into community_referrals values
        ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000010');
    `);
    await db.exec(migration);
    await db.exec("set role anon");
    assert.deepEqual((await db.query("select username from gb_ambassador_directory()")).rows, [{ username: "Real" }]);
    await assert.rejects(db.query("select * from gb_my_creator_membership()"), /permission denied/);
    await assert.rejects(db.query("select * from gb_creator_directory_rows(true)"), /permission denied/);
    await db.exec("reset role; set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'");
    assert.deepEqual(
      (await db.query("select username, recruits, qualified from gb_my_creator_membership()")).rows,
      [{ username: "MailinatorUser", recruits: 1, qualified: 1 }],
    );
    assert.deepEqual((await db.query("select username from gb_ambassador_directory()")).rows, [{ username: "Real" }]);
  } finally {
    await db.close();
  }
});
