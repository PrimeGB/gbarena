import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(
  new URL("../supabase/migrations/20261211000000_ai_weekly_battlefield_news.sql", import.meta.url),
  "utf8",
);
const founder = "00000000-0000-0000-0000-000000000001";

test("weekly Battlefield migration scopes scheduled claims and guards publication", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.profiles (id uuid primary key, role text not null);
      insert into public.profiles values ('${founder}', 'owner');
      create function public.has_staff_permission(text) returns boolean language sql stable
        as $$ select true $$;
      create table public.ai_scheduled_tasks (
        id uuid primary key default gen_random_uuid(),
        task_key text unique not null,
        name text not null,
        schedule text not null,
        timezone text not null,
        action text not null constraint ai_scheduled_tasks_action_check check (action in ('web_fetch')),
        payload jsonb not null default '{}'::jsonb,
        status text not null,
        next_run_at timestamptz not null,
        attempts integer not null default 0,
        max_attempts integer not null default 3,
        created_by uuid,
        updated_at timestamptz not null default now()
      );
      create table public.ai_scheduled_runs (
        id uuid primary key default gen_random_uuid(),
        task_id uuid not null references public.ai_scheduled_tasks(id) on delete cascade,
        status text not null,
        result jsonb,
        error text,
        created_at timestamptz not null default now(),
        started_at timestamptz,
        finished_at timestamptz
      );
      ${migration}
    `);

    const claimed = await db.query("select * from public.gb_ai_scheduler_claim_weekly_bf6_news(1)");
    assert.equal(claimed.rows.length, 1);
    assert.equal(claimed.rows[0].action, "battlefield_weekly_news_draft");
    assert.deepEqual(claimed.rows[0].payload, {});
    assert.equal(
      (await db.query("select task_key from public.ai_scheduled_tasks where id = $1", [claimed.rows[0].task_id])).rows[0].task_key,
      "weekly-bf6-news-draft",
    );

    const inserted = await db.query(`
      insert into public.ai_weekly_news_drafts
        (game, week_start, title, summary, announcement_text, slide_svg)
      values ('battlefield-6', '2026-12-07', 'Weekly update', 'Summary', 'Announcement', '<svg></svg>')
      returning id
    `);
    const draftId = inserted.rows[0].id;
    await db.query("select * from public.gb_ai_news_draft_claim_publish($1, $2)", [draftId, founder]);
    assert.equal(
      (await db.query("select status from public.ai_weekly_news_drafts where id = $1", [draftId])).rows[0].status,
      "publishing",
    );
    await db.query("select public.gb_ai_news_draft_mark_published($1, $2)", [draftId, "1508547942187798529"]);
    assert.deepEqual(
      (await db.query("select status, published_message_id from public.ai_weekly_news_drafts where id = $1", [draftId])).rows[0],
      { status: "published", published_message_id: "1508547942187798529" },
    );

    const second = await db.query(`
      insert into public.ai_weekly_news_drafts
        (game, week_start, title, summary, announcement_text, slide_svg)
      values ('battlefield-6', '2026-12-14', 'Next update', 'Summary', 'Announcement', '<svg></svg>')
      returning id
    `);
    await db.query("select * from public.gb_ai_news_draft_claim_publish($1, $2)", [second.rows[0].id, founder]);
    await db.query("select public.gb_ai_news_draft_release_publish($1)", [second.rows[0].id]);
    assert.equal(
      (await db.query("select status from public.ai_weekly_news_drafts where id = $1", [second.rows[0].id])).rows[0].status,
      "draft",
    );
    assert.equal(
      (await db.query("select has_function_privilege('authenticated', 'public.gb_ai_news_draft_claim_publish(uuid,uuid)', 'execute') as allowed")).rows[0].allowed,
      false,
    );
  } finally {
    await db.close();
  }
});
