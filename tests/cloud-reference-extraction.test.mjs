import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261207221000_cloud_reference_extraction.sql", import.meta.url), "utf8");

test("reference extraction preserves content between repeated page sections and recovers only matching exhausted tasks", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table ai_scheduled_tasks (
        id integer primary key, task_key text, status text, attempts integer,
        max_attempts integer, next_run_at timestamptz, updated_at timestamptz
      );
      create table ai_scheduled_runs (
        task_id integer, error text, created_at timestamptz
      );
      insert into ai_scheduled_tasks values
        (1, 'cloud-reference-locks', 'active', 3, 3, now() + interval '1 day', now()),
        (2, 'cloud-reference-rls', 'active', 3, 3, now() + interval '1 day', now()),
        (3, 'cloud-reference-http', 'paused', 3, 3, now() + interval '1 day', now()),
        (4, 'other', 'active', 3, 3, now() + interval '1 day', now());
      insert into ai_scheduled_runs values
        (1, 'Reference contained insufficient readable text', now()),
        (2, 'Reference retrieval failed', now()),
        (3, 'Reference contained insufficient readable text', now()),
        (4, 'Reference contained insufficient readable text', now());
      ${migration}
    `);
    const html = `<title>Documentation</title><header>Navigation</header>
      <main>${"Important reference content. ".repeat(20)}</main>
      <script>secret_script_content()</script><header>More navigation</header>
      <footer>Footer</footer>`;
    const excerpt = (await db.query("select public.gb_ai_reference_excerpt($1) as text", [html])).rows[0].text;
    assert.match(excerpt, /Important reference content/);
    assert.doesNotMatch(excerpt, /Navigation|navigation|secret_script_content|Footer/);
    assert.equal((await db.query("select length(public.gb_ai_reference_excerpt($1)) as length", ["x".repeat(7000)])).rows[0].length, 6000);
    assert.deepEqual((await db.query("select id, attempts from ai_scheduled_tasks order by id")).rows,
      [{ id: 1, attempts: 0 }, { id: 2, attempts: 3 }, { id: 3, attempts: 3 }, { id: 4, attempts: 3 }]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select public.gb_ai_reference_excerpt('test')"), /permission denied/);
  } finally {
    await db.close();
  }
});
