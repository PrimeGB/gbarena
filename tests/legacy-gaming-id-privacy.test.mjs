import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261206143000_private_legacy_gaming_ids.sql", import.meta.url), "utf8");
const publicMigration = await readFile(new URL("../supabase/migrations/20261207010000_public_linked_gaming_ids.sql", import.meta.url), "utf8");
const a = "00000000-0000-0000-0000-000000000001";
const b = "00000000-0000-0000-0000-000000000002";
const c = "00000000-0000-0000-0000-000000000003";
const idColumns = ["xbox_gt", "psn_gt", "nintendo_gt", "pc_gt", "gt_xbox", "gt_playstation", "gt_nintendo", "gt_pc"];

async function setup(traceLocks = false) {
  const db = new PGlite();
  const lockStatement = "perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));";
  assert.ok(migration.includes(lockStatement));
  const migrationSql = traceLocks
    ? migration.replace(lockStatement, `insert into public.fixture_profile_lock_trace(lock_key) values (v_lock_key); ${lockStatement}`)
    : migration;
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    create table public.profiles (
      id uuid primary key, username text, email text, ${idColumns.map((c) => `${c} text`).join(", ")},
      xp int default 0, wins int default 0, losses int default 0,
      rating_points int default 0, rank_points int default 0, gb_wins int default 0, gb_losses int default 0,
      gb_rank_points int default 0, overall_wins int default 0, overall_losses int default 0,
      gamertag_locks jsonb default '{}'::jsonb
    );
    alter table public.profiles enable row level security;
    create policy read_profiles on public.profiles for select to anon, authenticated using (true);
    create policy update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
    create policy insert_own on public.profiles for insert to authenticated with check (id = auth.uid());
    grant select (id, username, ${idColumns.join(", ")}) on public.profiles to anon, authenticated;
    grant insert, update on public.profiles to authenticated;
    create table public.gaming_accounts (
      id uuid primary key default gen_random_uuid(), user_id uuid, platform text, category text, game text,
      account_id text, verified boolean not null default false, locked_until timestamptz
    );
    alter table public.gaming_accounts enable row level security;
    create policy gaming_accounts_public_read on public.gaming_accounts for select to anon, authenticated using (true);
    create policy gaming_accounts_manage_own on public.gaming_accounts for all to authenticated
      using (user_id = auth.uid()) with check (user_id = auth.uid());
    grant select on public.gaming_accounts to anon, authenticated;
    grant insert, update, delete on public.gaming_accounts to authenticated;
    create table public.profile_linked_ids (id uuid primary key default gen_random_uuid(), user_id uuid, service text, account_id text, created_at timestamptz default now());
    create table public.fixture_profile_lock_trace (lock_key text);
    alter table public.profile_linked_ids enable row level security;
    create policy "Linked profile IDs are public" on public.profile_linked_ids for select to anon, authenticated using (true);
    create policy "Players manage their linked profile IDs" on public.profile_linked_ids for all to authenticated
      using (user_id = auth.uid()) with check (user_id = auth.uid());
    grant select on public.profile_linked_ids to anon, authenticated;
    grant insert, update, delete on public.profile_linked_ids to authenticated;
    create function public.has_staff_permission(text) returns boolean language sql stable as $$ select false $$;
    create function public.gb_is_db_role() returns boolean language sql stable as $$ select current_user in ('postgres','supabase_admin','service_role') $$;
    create function public.gb_gaming_id_cooldown_enabled() returns boolean language sql immutable as $$ select true $$;
    create function public.fixture_apply_result(p_id uuid) returns void language sql security definer as $$
      update public.profiles set xp = xp + 1 where id = p_id
    $$;
    create function public.gb_guard_profile_columns() returns trigger language plpgsql as $$ begin return new; end $$;
    create function public.gb_guard_gaming_account() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger profiles_guard before insert or update on public.profiles for each row execute function public.gb_guard_profile_columns();
    create trigger gaming_accounts_guard before insert or update or delete on public.gaming_accounts for each row execute function public.gb_guard_gaming_account();
    insert into public.profiles(id,username,xbox_gt,gt_xbox,psn_gt,gt_playstation,nintendo_gt,gt_nintendo,pc_gt,gt_pc)
      values ('${a}','alpha',null,'Alpha',null,'ExistingPS',null,null,null,'SteamA'),
             ('${b}','bravo','OldXbox','Taken','ExistingPS','NewPS','OldNintendo','NewNintendo','OldPC','SteamB');
    insert into public.gaming_accounts(user_id,platform,category,game,account_id) values ('${b}','xbox','game','game','Other-Tag');
    insert into public.profile_linked_ids(user_id,service,account_id) values ('${a}','EA','private-a'), ('${b}','EA','private-b');
    ${migrationSql}
  `);
  return db;
}

async function identity(db, id) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

test("legacy IDs are private while public profile data and own IDs remain accessible", async () => {
  const db = await setup();
  try {
    await db.exec("set role anon");
    assert.equal((await db.query("select username from public.profiles order by id")).rows.length, 2);
    for (const column of idColumns) await assert.rejects(db.query(`select ${column} from public.profiles`), /permission denied/);
    for (const table of ["gaming_accounts", "profile_linked_ids"]) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
    await assert.rejects(db.query("select * from public.gb_my_legacy_profile_ids()"), /permission denied/);
    await db.exec("reset role; set role authenticated");
    await identity(db, a);
    for (const column of idColumns) await assert.rejects(db.query(`select ${column} from public.profiles where id=$1`, [a]), /permission denied/);
    assert.equal((await db.query("select gt_xbox from public.gb_my_legacy_profile_ids()")).rows[0].gt_xbox, "Alpha");
    assert.deepEqual((await db.query("select account_id from public.profile_linked_ids")).rows, [{ account_id: "private-a" }]);
    assert.equal((await db.query("select * from public.gaming_accounts")).rows.length, 0);
    await identity(db, b);
    assert.equal((await db.query("select gt_xbox from public.gb_my_legacy_profile_ids()")).rows[0].gt_xbox, "Taken");
    assert.equal((await db.query("select account_id from public.gaming_accounts")).rows[0].account_id, "Other-Tag");
  } finally { await db.close(); }
});

test("public linked IDs are readable without granting edits or other private columns", async () => {
  const db = await setup();
  try {
    await db.exec(publicMigration);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      if (role === "authenticated") await identity(db, a);
      assert.equal((await db.query("select gt_xbox from public.profiles where id=$1", [b])).rows[0].gt_xbox, "Taken");
      assert.equal((await db.query("select account_id from public.gaming_accounts where user_id=$1", [b])).rows[0].account_id, "Other-Tag");
      assert.equal((await db.query("select account_id from public.profile_linked_ids where user_id=$1", [b])).rows[0].account_id, "private-b");
      await assert.rejects(db.query("select email from public.profiles"), /permission denied/);
      if (role === "authenticated") {
        assert.equal((await db.query("update public.profile_linked_ids set account_id='stolen' where user_id=$1 returning id", [b])).rows.length, 0);
        assert.equal((await db.query("update public.gaming_accounts set account_id='stolen' where user_id=$1 returning id", [b])).rows.length, 0);
      }
      await db.exec("reset role");
    }
  } finally { await db.close(); }
});

test("profile aliases reject another user's IDs in both directions while unchanged duplicates remain editable", async () => {
  const db = await setup();
  try {
    await identity(db, a);
    await db.exec("set role authenticated");
    const cases = [
      ["xbox_gt", " taken "], ["gt_xbox", "oldxbox"],
      ["psn_gt", "newps"], ["gt_playstation", "existingps"],
      ["nintendo_gt", "newnintendo"], ["gt_nintendo", "oldnintendo"],
      ["pc_gt", "steamb"], ["gt_pc", "oldpc"],
    ];
    for (const [field, value] of cases) {
      await assert.rejects(db.query(`update public.profiles set ${field}=$1 where id=$2`, [value, a]), /already linked/);
    }
    await db.query("update public.profiles set username='renamed',gt_playstation='ExistingPS' where id=$1", [a]);
    await identity(db, c);
    for (const [field, value] of cases) {
      await assert.rejects(db.query(`insert into public.profiles(id,username,${field}) values ($1,'charlie',$2)`, [c, value]), /already linked/);
    }
  } finally { await db.close(); }
});

test("profile identity locks are provider-scoped, deduplicated and acquired in deterministic order", async () => {
  const db = await setup(true);
  try {
    await identity(db, c);
    await db.exec("set role authenticated; begin");
    await db.query(`insert into public.profiles(id,username,xbox_gt,gt_xbox,psn_gt,gt_pc)
      values ($1,'charlie','SameTag',' sametag ','Zen','Aardvark')`, [c]);
    await db.exec("reset role");
    const locks = await db.query("select lock_key from public.fixture_profile_lock_trace");
    assert.deepEqual(locks.rows.map((row) => row.lock_key), [
      "legacy-profile-id:pc:aardvark",
      "legacy-profile-id:playstation:zen",
      "legacy-profile-id:xbox:sametag",
    ]);
    await db.exec("rollback");
  } finally { await db.close(); }
});

test("private IDs remain editable with duplicate and privilege guards intact", async () => {
  const db = await setup();
  try {
    await db.exec("set role authenticated");
    await identity(db, a);
    await db.query("select set_config('request.jwt.claim.role','service_role',false)");
    await assert.rejects(db.query("select public.gb_guard_private_profile_gamertag_duplicate()"), /permission denied/);
    await assert.rejects(db.query("select public.gb_guard_private_gaming_account_duplicate()"), /permission denied/);
    await assert.rejects(db.query("update public.profiles set gt_xbox='Taken' where id=$1", [a]), /already linked/);
    await assert.rejects(db.query("update public.profiles set xp=9 where id=$1", [a]), /only be changed by verified match results/);
    await db.query("select public.fixture_apply_result($1)", [a]);
    await db.query("update public.profiles set gt_pc='New-PC',username='new-alpha' where id=$1", [a]);
    assert.equal((await db.query("select gt_pc from public.gb_my_legacy_profile_ids()")).rows[0].gt_pc, "New-PC");
    await assert.rejects(db.query("insert into public.gaming_accounts(user_id,platform,category,game,account_id) values ($1,'xbox','game','game','other-tag')", [a]), /already linked/);
    await db.query("insert into public.gaming_accounts(user_id,platform,category,game,account_id) values ($1,'xbox','game','game','fresh')", [a]);
    await assert.rejects(db.query("update public.gaming_accounts set account_id='new' where user_id=$1", [a]), /locked/);
    await db.query("update public.profile_linked_ids set account_id='updated' where user_id=$1", [a]);
    assert.equal((await db.query("select account_id from public.profile_linked_ids")).rows[0].account_id, "updated");
    assert.equal((await db.query("update public.profile_linked_ids set account_id='stolen' where user_id=$1 returning id", [b])).rows.length, 0);
    await identity(db, c);
    await assert.rejects(db.query("insert into public.profiles(id,username,gt_xbox) values ($1,'charlie','Taken')", [c]), /already linked/);
    await db.query("insert into public.profiles(id,username,gt_xbox) values ($1,'charlie','Fresh')", [c]);
  } finally { await db.close(); }
});

test("duplicate checks acquire transaction locks and reject unsafe isolation", async () => {
  const db = await setup();
  try {
    await identity(db, a);
    await db.exec("set role authenticated; begin");
    await db.query("update public.profiles set gt_pc='New-PC',gt_playstation='New-PS' where id=$1", [a]);
    await db.query("insert into public.gaming_accounts(user_id,platform,category,game,account_id) values ($1,'xbox','game','game','New-Tag')", [a]);
    assert.ok((await db.query("select count(*)::int as n from pg_locks where locktype='advisory' and pid=pg_backend_pid()")).rows[0].n >= 3);
    await db.exec("rollback; set role authenticated; begin isolation level repeatable read");
    assert.equal((await db.query("show transaction_isolation")).rows[0].transaction_isolation, "repeatable read");
    await assert.rejects(db.query("update public.profiles set gt_pc='Other-PC' where id=$1", [a]), /read committed isolation/);
    await db.exec("rollback; begin isolation level repeatable read");
    await assert.rejects(db.query("insert into public.gaming_accounts(user_id,platform,category,game,account_id) values ($1,'xbox','game','game','Other-New')", [a]), /read committed isolation/);
    await db.exec("rollback");
  } finally { await db.close(); }
});
