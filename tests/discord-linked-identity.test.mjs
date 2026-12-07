import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/20261207220000_verified_discord_identity.sql", import.meta.url), "utf8");
const discordId = "1508229536058183792";
const founder = "00000000-0000-0000-0000-000000000001";

test("Discord staff identity comes only from verified OAuth and the lookup is service-only", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      grant usage on schema public to anon, authenticated, service_role;
      create table auth.identities (provider text, provider_id text, user_id uuid,
        unique(provider_id, provider));
      create table public.profile_linked_ids (service text, account_id text, user_id uuid);
      insert into public.profile_linked_ids values ('discord', '${discordId}', '${founder}');
      insert into auth.identities values ('other', '${discordId}', '${founder}');
      ${migration}
      set role service_role;
    `);
    assert.equal((await db.query("select public.gb_discord_linked_user($1) as user_id", [discordId])).rows[0].user_id, null);
    await assert.rejects(db.query("select public.gb_discord_linked_user('invalid')"), /Invalid Discord user ID/);
    await db.exec("reset role");
    await db.query("insert into auth.identities values ('discord',$1,$2)", [discordId, founder]);
    await db.exec("set role service_role");
    assert.equal((await db.query("select public.gb_discord_linked_user($1) as user_id", [discordId])).rows[0].user_id, founder);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(db.query("select public.gb_discord_linked_user($1)", [discordId]), /permission denied/);
    }
  } finally {
    await db.close();
  }
});
