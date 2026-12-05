import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const access = await readFile(new URL("../supabase/migrations/20261205210000_private_profile_access.sql", import.meta.url), "utf8");
const correctType = await readFile(new URL("../supabase/migrations/20261205210030_correct_private_profile_birth_date_type.sql", import.meta.url), "utf8");
const restrict = await readFile(new URL("../supabase/migrations/20261205210100_restrict_authenticated_profile_details.sql", import.meta.url), "utf8");
const suspension = await readFile(new URL("../supabase/migrations/20261205220000_protect_profile_suspension_details.sql", import.meta.url), "utf8");
const suspensionGuard = await readFile(new URL("../supabase/migrations/20261205220100_guard_profile_suspension_changes.sql", import.meta.url), "utf8");
const suspensionManagement = await readFile(new URL("../supabase/migrations/20261127133500_account_suspension.sql", import.meta.url), "utf8");
const staffSuspensionFunction = suspensionManagement.slice(
  suspensionManagement.indexOf("create or replace function public.staff_set_user_suspended"),
  suspensionManagement.indexOf("create or replace function public.gb_block_if_suspended")
);
const userA = "00000000-0000-0000-0000-000000000001";
const userB = "00000000-0000-0000-0000-000000000002";
const founder = "00000000-0000-0000-0000-000000000003";

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create table public.profiles (
      id uuid primary key, username text, role text, email text, secondary_email text,
      date_of_birth text, full_name text, xbox_gt text, psn_gt text, nintendo_gt text,
      pc_gt text, gt_xbox text, gt_playstation text, gt_nintendo text, gt_pc text,
      xp int default 0, wins int default 0, losses int default 0, rating_points int default 0,
      rank_points int default 0, gb_wins int default 0, gb_losses int default 0,
      gb_rank_points int default 0, overall_wins int default 0, overall_losses int default 0,
      gamertag_locks jsonb default '{}'::jsonb, suspended boolean not null default false,
      suspended_at timestamptz, suspension_reason text
    );
    alter table public.profiles enable row level security;
    create policy public_profiles on public.profiles for select to anon, authenticated using (true);
    create policy own_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
    create policy own_insert on public.profiles for insert to authenticated with check (id = auth.uid());
    grant select (id, username, xbox_gt, gt_xbox) on public.profiles to anon;
    grant select, insert, update on public.profiles to authenticated;
    grant select (secondary_email, date_of_birth, full_name) on public.profiles to authenticated;
    create function public.gb_is_db_role() returns boolean language sql stable
      as $$ select current_user in ('postgres', 'supabase_admin', 'service_role') $$;
    create function public.has_staff_permission(text) returns boolean language sql stable
      as $$ select coalesce(current_setting('fixture.staff_access', true), 'no') = 'yes' $$;
    create function public.gb_gaming_id_cooldown_enabled() returns boolean language sql immutable
      as $$ select true $$;
    create function public.staff_has_portal_access() returns boolean language sql stable
      as $$ select coalesce(current_setting('fixture.portal_access', true), 'yes') = 'yes' $$;
    create function public.owner_require_access() returns void language plpgsql stable security definer
      set search_path = public, pg_temp as $$
      begin
        if auth.uid() is null or not public.staff_has_portal_access()
          or not exists (select 1 from public.profiles where id = auth.uid() and role = 'owner') then
          raise exception 'Founder access is required';
        end if;
      end;
      $$;
    revoke all on function public.owner_require_access() from public, anon, authenticated;
    insert into public.profiles (id, username, role, email, secondary_email, date_of_birth, full_name, xbox_gt) values
      ('${userA}', 'player-a', 'user', 'a@example.invalid', null, '2000-01-01', 'A', null),
      ('${userB}', 'player-b', 'user', 'b@example.invalid', 'second@example.invalid', '2001-01-01', 'B', 'Taken'),
      ('${founder}', 'founder', 'owner', 'founder@example.invalid', null, null, null, null);
    update public.profiles set suspension_reason = 'Example reason' where id = '${userB}';
    create table public.staff_activity_log(actor_id uuid, action text, target_type text, target_id text, reason text);
    ${staffSuspensionFunction}
    ${access}
    ${correctType}
    create trigger profiles_guard_columns before insert or update on public.profiles
      for each row execute function public.gb_guard_profile_columns();
    ${restrict}
    ${suspension}
    ${suspensionGuard}
  `);
  return db;
}

async function identity(db, id) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

test("private columns reject direct access while public profiles and own private data remain available", async () => {
  const db = await setup();
  try {
    await identity(db, userA);
    await db.exec("set role authenticated");
    const publicRows = await db.query("select id, username, xbox_gt from public.profiles order by id");
    assert.equal(publicRows.rows.length, 3);
    assert.equal(publicRows.rows[1].username, "player-b");
    for (const column of ["email", "secondary_email", "date_of_birth", "full_name", "suspended_at", "suspension_reason"]) {
      await assert.rejects(db.query(`select ${column} from public.profiles where id = $1`, [userB]), /permission denied/);
    }
    await assert.rejects(db.query("select * from public.profiles"), /permission denied/);
    const own = await db.query("select email, date_of_birth from public.gb_private_profile($1)", [userA]);
    assert.equal(own.rows[0].email, "a@example.invalid");
    assert.equal(own.rows[0].date_of_birth, "2000-01-01");
    await assert.rejects(db.query("select * from public.gb_private_profile($1)", [userB]), /Founder access is required/);
    const ownSuspension = await db.query("select suspended_at, suspension_reason from public.gb_private_suspension($1)", [userA]);
    assert.equal(ownSuspension.rows.length, 1);
    await assert.rejects(db.query("select * from public.gb_private_suspension($1)", [userB]), /Founder access is required/);
    await db.exec("reset role; set role anon");
    await assert.rejects(db.query("select * from public.gb_private_profile($1)", [userA]), /permission denied/);
    await assert.rejects(db.query("select * from public.gb_private_suspension($1)", [userA]), /permission denied/);
  } finally {
    await db.close();
  }
});

test("Founder access and normal profile edits remain available without weakening gaming-ID guards", async () => {
  const db = await setup();
  try {
    await identity(db, founder);
    await db.exec("set role authenticated");
    const privateRow = await db.query("select email from public.gb_private_profile($1)", [userB]);
    assert.equal(privateRow.rows[0].email, "b@example.invalid");
    assert.equal((await db.query("select * from public.gb_private_suspension($1)", [userB])).rows[0].suspension_reason, "Example reason");
    await db.query("select set_config('fixture.portal_access', 'no', false)");
    await assert.rejects(db.query("select * from public.gb_private_profile($1)", [userB]), /Founder access is required/);
    await assert.rejects(db.query("select * from public.gb_private_suspension($1)", [userB]), /Founder access is required/);
    await db.query("select set_config('fixture.portal_access', 'yes', false)");
    await identity(db, userA);
    const linked = await db.query("update public.profiles set secondary_email = $1 where id = $2 returning id", ["linked@example.invalid", userA]);
    assert.equal(linked.rows[0].id, userA);
    assert.equal((await db.query("select secondary_email from public.gb_private_profile()")).rows[0].secondary_email, "linked@example.invalid");
    await assert.rejects(db.query("update public.profiles set xbox_gt = $1 where id = $2", ["Taken", userA]), /already linked/);
    await db.query("update public.profiles set gt_xbox = $1 where id = $2", ["Fresh", userA]);
    await assert.rejects(db.query("update public.profiles set xp = 1 where id = $1", [userA]), /only be changed by verified match results/);
    const other = await db.query("update public.profiles set username = 'changed' where id = $1 returning id", [userB]);
    assert.equal(other.rows.length, 0);
    await db.query("insert into public.profiles (id, username) values ($1, $2) on conflict (id) do update set username = excluded.username", [userA, "updated"]);
    assert.equal((await db.query("select username from public.profiles where id = $1", [userA])).rows[0].username, "updated");
  } finally {
    await db.close();
  }
});

test("unexpected anonymous table grants abort the privilege change", async () => {
  const db = await setup();
  try {
    await db.exec("grant select on public.profiles to anon");
    await assert.rejects(db.exec(`begin; ${restrict} commit;`), /Unexpected public profile table SELECT grant/);
    await db.exec("rollback");
  } finally {
    await db.close();
  }
});

test("unexpected authenticated table grants abort suspension privilege changes", async () => {
  const db = await setup();
  try {
    await db.exec("drop function public.gb_private_suspension(uuid); grant select on public.profiles to authenticated");
    await assert.rejects(db.exec(`begin; ${suspension} commit;`), /Unexpected profile table SELECT grant/);
    await db.exec("rollback");
  } finally {
    await db.close();
  }
});

test("users cannot alter suspension details, while authorized staff can manage them", async () => {
  const db = await setup();
  try {
    await db.query("update public.profiles set suspended = true where id = $1", [userA]);
    await identity(db, userA);
    await db.exec("set role authenticated");
    for (const change of ["suspended = false", "suspended_at = now()", "suspension_reason = 'changed'"]) {
      await assert.rejects(db.query(`update public.profiles set ${change} where id = $1`, [userA]), /only be changed through staff management/);
    }
    await assert.rejects(
      db.query("insert into public.profiles (id, username, suspended) values ($1, 'user', true) on conflict (id) do update set suspended = excluded.suspended", [userA]),
      /only be changed through staff management/
    );
    await assert.rejects(db.query("select public.staff_set_user_suspended($1, true, 'reason')", [userB]), /Staff access required/);
    await db.query("select set_config('fixture.staff_access', 'yes', false)");
    await db.query("select public.staff_set_user_suspended($1, true, 'reason')", [userB]);
    assert.equal((await db.query("select suspended from public.profiles where id = $1", [userB])).rows[0].suspended, true);
    await db.query("select public.staff_set_user_suspended($1, false, null)", [userB]);
    assert.equal((await db.query("select suspended from public.profiles where id = $1", [userB])).rows[0].suspended, false);
  } finally {
    await db.close();
  }
});
