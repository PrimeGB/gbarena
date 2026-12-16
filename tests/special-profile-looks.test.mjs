import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261215190000_special_profile_looks.sql", import.meta.url), "utf8");
const fullProfileMigration = await readFile(new URL("../supabase/migrations/20261215192000_full_profile_look_rewards.sql", import.meta.url), "utf8");
const founder = "00000000-0000-0000-0000-000000000001";
const player = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.profiles(id uuid primary key, username text, role text);
    create table public.special_profile_access(user_id uuid primary key references public.profiles, granted_by uuid);
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function public.gb_require_founder() returns uuid language plpgsql security definer as $$
    begin
      if not exists (select 1 from public.profiles where id=auth.uid() and role='owner') then raise exception 'Founder required'; end if;
      return auth.uid();
    end $$;
    create function public.gb_my_special_profile_access() returns boolean language plpgsql security definer as $$
    begin
      if auth.uid() is null then raise exception 'Sign in'; end if;
      return exists(select 1 from public.profiles where id=auth.uid() and role='owner')
        or exists(select 1 from public.special_profile_access where user_id=auth.uid());
    end $$;
    insert into public.profiles values ('${founder}', 'Founder', 'owner'), ('${player}', 'Player', 'member'), ('${other}', 'Other', 'member');
    insert into storage.objects values ('special-profile-looks', 'background.png'), ('special-profile-looks', 'banner.png');
    grant usage on schema public, auth, storage to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    ${migration}
    ${fullProfileMigration}
  `);
  return db;
}

async function identity(db, id) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

test("Founders award independent looks; only unlocked owners can select them, and relocking hides them", async () => {
  const db = await setup();
  try {
    await identity(db, founder);
    await db.exec("set role authenticated");
    const background = (await db.query("select public.gb_founder_create_profile_look('Night', 'background', 'background.png') as id")).rows[0].id;
    const banner = (await db.query("select public.gb_founder_create_profile_look('Victory', 'banner', 'banner.png') as id")).rows[0].id;
    await db.query("select public.gb_founder_set_profile_look_award('Player', $1, true)", [background]);
    await db.query("select public.gb_founder_set_profile_look_award('Player', $1, true)", [banner]);
    await identity(db, player);
    await assert.rejects(db.query("select * from public.gb_my_profile_looks()"), /locked/);
    await assert.rejects(db.query("select public.gb_select_profile_look('background', $1)", [background]), /locked/);
    await assert.rejects(db.query("select public.gb_founder_set_profile_look_award('Other', $1, true)", [background]), /Founder required/);
    await db.exec("reset role");
    await db.query("insert into public.special_profile_access values ($1,$2)", [player, founder]);
    await db.exec("set role authenticated");
    assert.equal((await db.query("select * from public.gb_my_profile_looks()")).rows.length, 2);
    await assert.rejects(db.query("select public.gb_select_profile_look('banner', $1)", [background]), /not been awarded/);
    await db.query("select public.gb_select_profile_look('background', $1)", [background]);
    await db.query("select public.gb_select_profile_look('banner', $1)", [banner]);
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 2);
    await identity(db, other);
    await db.exec("reset role");
    await db.query("insert into public.special_profile_access values ($1,$2)", [other, founder]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select public.gb_select_profile_look('background', $1)", [background]), /not been awarded/);
    await db.exec("reset role");
    await db.query("delete from public.special_profile_access where user_id=$1", [player]);
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 0);
    await db.query("insert into public.special_profile_access values ($1,$2)", [player, founder]);
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 2);
    await identity(db, founder);
    await db.exec("set role authenticated");
    await db.query("select public.gb_founder_set_profile_look_award('Player', $1, false)", [background]);
    assert.deepEqual((await db.query("select kind from public.gb_profile_selected_looks($1)", [player])).rows, [{ kind: "banner" }]);
    await identity(db, player);
    await db.query("select public.gb_select_profile_look('banner', null)");
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 0);
    await assert.rejects(db.query("select * from public.special_profile_look_awards"), /permission denied/);
  } finally { await db.close(); }
});

test("full profile rewards apply a matching banner, background and theme instead of a banner-only reward", async () => {
  const db = await setup();
  try {
    await identity(db, founder);
    await db.exec("set role authenticated");
    const banner = (await db.query("select public.gb_founder_create_profile_look('Banner', 'banner', 'banner.png') as id")).rows[0].id;
    const full = (await db.query("select public.gb_founder_create_full_profile_look('Complete', 'background.png', 'banner.png', 'ice') as id")).rows[0].id;
    await assert.rejects(db.query("select public.gb_founder_create_full_profile_look('Invalid', 'background.png', 'missing.png', 'ice')"), /Choose a name/);
    await assert.rejects(db.query("select public.gb_founder_create_full_profile_look('Invalid', 'background.png', 'banner.png', null)"), /Choose a name/);
    await db.query("select public.gb_founder_set_profile_look_award('Player', $1, true)", [full]);
    await db.query("select public.gb_founder_set_profile_look_award('Player', $1, true)", [banner]);
    await db.exec("reset role");
    await db.query("insert into public.special_profile_access values ($1,$2)", [player, founder]);
    await db.exec("set role authenticated");
    await identity(db, player);
    await db.query("select public.gb_select_profile_look('banner', $1)", [banner]);
    await db.query("select public.gb_select_profile_look('full_profile', $1)", [full]);
    assert.deepEqual((await db.query("select * from public.gb_profile_selected_looks($1) order by kind", [player])).rows, [
      { kind: "background", image_path: "background.png" },
      { kind: "banner", image_path: "banner.png" },
      { kind: "theme", image_path: "ice" },
    ]);
    assert.equal((await db.query("select kind from public.gb_my_profile_looks() where selected")).rows[0].kind, "full_profile");
    await assert.rejects(db.query("select public.gb_founder_create_full_profile_look('No', 'background.png', 'banner.png', 'ice')"), /Founder required/);
    await db.exec("reset role");
    await db.query("delete from public.special_profile_access where user_id=$1", [player]);
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 0);
    await db.query("insert into public.special_profile_access values ($1,$2)", [player, founder]);
    assert.equal((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows.length, 3);
    await db.exec("set role authenticated");
    await db.query("select public.gb_select_profile_look('banner', $1)", [banner]);
    assert.deepEqual((await db.query("select * from public.gb_profile_selected_looks($1)", [player])).rows, [{ kind: "banner", image_path: "banner.png" }]);
    await identity(db, other);
    await db.exec("reset role");
    await db.query("insert into public.special_profile_access values ($1,$2)", [other, founder]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select public.gb_select_profile_look('full_profile', $1)", [full]), /not been awarded/);
  } finally { await db.close(); }
});
