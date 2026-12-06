import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261205230300_founder_notification_preferences.sql", import.meta.url), "utf8");
const founder = "00000000-0000-0000-0000-000000000001";
const member = "00000000-0000-0000-0000-000000000002";
const staff = "00000000-0000-0000-0000-000000000003";

test("Founder notification preferences are private, persistent, and Founder-controlled", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles(id uuid primary key, username text, role text);
      insert into public.profiles values
        ('${founder}', 'Prime', 'owner'),
        ('${member}', 'member', 'member'),
        ('${staff}', 'staff', 'admin');
      ${migration}
      set role authenticated;
      select set_config('request.jwt.claim.sub', '${founder}', false);
    `);
    const defaults = (await db.query("select public.gb_get_founder_notifications() as settings")).rows[0].settings;
    assert.deepEqual(defaults, {
      notify_all: true,
      notify_requests: true,
      notify_reports: true,
      notify_staff_actions: true,
      notify_community: true,
    });
    await db.exec("select public.gb_update_founder_notifications(p_notify_reports := false, p_notify_community := false)");
    await db.exec("select public.gb_update_founder_notifications(p_notify_requests := false)");
    const updated = (await db.query("select public.gb_get_founder_notifications() as settings")).rows[0].settings;
    assert.deepEqual(updated, { ...defaults, notify_requests: false, notify_reports: false, notify_community: false });
    await assert.rejects(db.exec("select * from public.founder_notification_preferences"), /permission denied/);
    await assert.rejects(db.exec("update public.founder_notification_preferences set notify_all = true"), /permission denied/);
    await assert.rejects(db.exec("select public.gb_founder_notification_caller()"), /permission denied/);

    for (const id of [member, staff]) {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
      await assert.rejects(db.exec("select public.gb_get_founder_notifications()"), /Only the Founder/);
      await assert.rejects(db.exec("select public.gb_update_founder_notifications(false)"), /Only the Founder/);
    }
    await db.exec("reset role");
    await db.exec(migration);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${founder}', false)`);
    assert.deepEqual((await db.query("select public.gb_get_founder_notifications() as settings")).rows[0].settings, updated);
    await db.exec("reset role; set role anon");
    await assert.rejects(db.exec("select public.gb_get_founder_notifications()"), /permission denied/);
    await assert.rejects(db.exec("select public.gb_update_founder_notifications(false)"), /permission denied/);
  } finally {
    await db.close();
  }
});
