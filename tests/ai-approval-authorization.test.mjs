import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const agentControl = await readFile(new URL("../supabase/migrations/20261130000000_ai_agent_control.sql", import.meta.url), "utf8");
const protectApprovals = await readFile(new URL("../supabase/migrations/20261205230000_protect_ai_tool_approvals.sql", import.meta.url), "utf8");
const founder = "00000000-0000-0000-0000-000000000001";
const staff = "00000000-0000-0000-0000-000000000002";
const request = "00000000-0000-0000-0000-000000000003";

test("staff cannot alter approval requests directly but Founder RPC approval and claim still work", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.profiles(id uuid primary key, role text);
      insert into public.profiles values ('${founder}', 'owner'), ('${staff}', 'staff');
      create function public.has_staff_permission(text) returns boolean language sql stable
        as $$ select coalesce(current_setting('fixture.staff_access', true), 'no') = 'yes' $$;
      create function public.gb_ai_log(uuid, text, text, jsonb) returns void language sql as $$ select $$;
      create table public.ai_tool_requests (
        id uuid primary key, requested_at timestamptz not null default now(), status text not null,
        tool_name text not null, arguments jsonb not null, reviewed_by uuid,
        reviewed_at timestamptz, decision_reason text
      );
      alter table public.ai_tool_requests enable row level security;
      create policy "Staff read AI tool requests" on public.ai_tool_requests
        for select using (public.has_staff_permission('staff_access'));
      create policy "Staff decide AI tool requests" on public.ai_tool_requests
        for update using (public.has_staff_permission('staff_access'))
        with check (public.has_staff_permission('staff_access'));
      grant select, update on public.ai_tool_requests to anon, authenticated, service_role;
      grant update (arguments) on public.ai_tool_requests to authenticated;
      ${agentControl}
      insert into public.ai_tool_requests(id,status,tool_name,arguments,actor_id)
        values ('${request}','pending','example','{"value":"original"}','${founder}');
      select set_config('fixture.staff_access', 'yes', false);
      set role authenticated;
      update public.ai_tool_requests set arguments='{"value":"tampered"}' where id='${request}';
      reset role;
      update public.ai_tool_requests set arguments='{"value":"original"}' where id='${request}';
      ${protectApprovals}
    `);
    await db.exec("set role authenticated");
    const visible = await db.query("select status, arguments from public.ai_tool_requests");
    assert.equal(visible.rows.length, 1);
    assert.deepEqual(visible.rows[0].arguments, { value: "original" });
    await assert.rejects(db.exec(`update public.ai_tool_requests set arguments='{"value":"tampered"}' where id='${request}'`), /permission denied/);
    await assert.rejects(db.exec(`update public.ai_tool_requests set status='approved' where id='${request}'`), /permission denied/);
    await assert.rejects(db.query("select public.gb_ai_approve_tool($1, $2)", [request, founder]), /permission denied/);
    await db.exec("reset role; set role service_role");
    await assert.rejects(db.query("select public.gb_ai_approve_tool($1, $2)", [request, staff]), /Founder confirmation required/);
    assert.equal((await db.query("select public.gb_ai_approve_tool($1, $2) as approved", [request, founder])).rows[0].approved, true);
    assert.equal((await db.query("select public.gb_ai_claim_tool($1, $2) as claimed", [request, founder])).rows[0].claimed, true);
    assert.equal((await db.query("select public.gb_ai_claim_tool($1, $2) as claimed", [request, founder])).rows[0].claimed, false);
    await db.exec("reset role; set role authenticated; select set_config('fixture.staff_access', 'no', false)");
    assert.equal((await db.query("select id from public.ai_tool_requests")).rows.length, 0);
    await db.exec("reset role; set role anon; select set_config('fixture.staff_access', 'yes', false)");
    await assert.rejects(db.exec(`update public.ai_tool_requests set status='pending' where id='${request}'`), /permission denied/);
  } finally {
    await db.close();
  }
});
