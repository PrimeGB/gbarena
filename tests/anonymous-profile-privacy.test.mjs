import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261205160000_protect_anonymous_profile_details.sql", import.meta.url), "utf8");
const regression = await readFile(new URL("./anonymous-profile-privacy.sql", import.meta.url), "utf8");

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create table public.profiles (
      id uuid primary key, username text, email text,
      secondary_email text, date_of_birth date, full_name text
    );
    alter table public.profiles enable row level security;
    create policy public_profiles on public.profiles for select to anon, authenticated using (true);
    grant usage on schema public to anon, authenticated;
    grant select (id, username, secondary_email, date_of_birth, full_name) on public.profiles to anon;
    grant select on public.profiles to authenticated;
    insert into public.profiles values
      ('00000000-0000-0000-0000-000000000001', 'fixture', 'one@example.invalid', 'two@example.invalid', '2000-01-01', 'Fixture');
  `);
  return db;
}

test("anonymous users cannot read private profile details", async () => {
  const db = await setup();
  try {
    await assert.rejects(db.exec(regression), /Anonymous users can read private profile details/);
    await db.exec("rollback");
    await db.exec(`begin; ${migration} commit;`);
    await db.exec(regression);
    await db.exec("set role anon");
    assert.equal((await db.query("select username from public.profiles")).rows[0].username, "fixture");
    for (const column of ["email", "secondary_email", "date_of_birth", "full_name"]) {
      await assert.rejects(db.query(`select ${column} from public.profiles`), /permission denied/);
    }
    await db.exec("reset role; set role authenticated");
    assert.equal((await db.query("select secondary_email from public.profiles")).rows[0].secondary_email, "two@example.invalid");
  } finally {
    await db.close();
  }
});

test("unexpected anonymous table grants abort the migration", async () => {
  const db = await setup();
  try {
    await db.exec("grant select on public.profiles to anon");
    await assert.rejects(db.exec(`begin; ${migration} commit;`), /Anonymous profile table-level SELECT/);
    await db.exec("rollback");
    assert.equal((await db.query("select has_table_privilege('anon', 'public.profiles', 'SELECT') as allowed")).rows[0].allowed, true);
  } finally {
    await db.close();
  }
});
