import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261205230200_restrict_public_table_truncation.sql", import.meta.url), "utf8");

test("existing and future tables prevent client truncation without blocking normal access", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      alter default privileges for role postgres in schema public
        grant select,update,truncate on tables to anon,authenticated,service_role;
      create table public.existing(id integer primary key, value text);
      insert into public.existing values (1,'before');
      alter table public.existing enable row level security;
      create policy own_access on public.existing for all to authenticated using (true) with check (true);
      ${migration}
      create table public.future(id integer primary key);
    `);
    for (const role of ["anon", "authenticated"]) {
      for (const table of ["existing", "future"]) {
        const result = await db.query("select has_table_privilege($1,$2,'truncate') as allowed", [role, `public.${table}`]);
        assert.equal(result.rows[0].allowed, false);
      }
    }
    assert.equal((await db.query("select has_table_privilege('service_role','public.existing','truncate') as allowed")).rows[0].allowed, true);
    assert.equal((await db.query("select has_table_privilege('service_role','public.future','truncate') as allowed")).rows[0].allowed, true);
    await db.exec("set role authenticated");
    await assert.rejects(db.exec("truncate public.existing"), /permission denied/);
    await db.exec("update public.existing set value='after' where id=1");
    assert.equal((await db.query("select value from public.existing where id=1")).rows[0].value, "after");
  } finally {
    await db.close();
  }
});
