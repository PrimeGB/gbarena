import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const original = await readFile(new URL("../supabase/migrations/20261206000000_founder_notifications_merged.sql", import.meta.url), "utf8");
const correction = await readFile(new URL("../supabase/migrations/20261206000003_founder_notification_reconciliation.sql", import.meta.url), "utf8");
const emailMigration = await readFile(new URL("../supabase/migrations/20261116230000_pause_emails_and_award_email_copy.sql", import.meta.url), "utf8");
const bugMigration = await readFile(new URL("../supabase/migrations/20261107090000_tiered_bug_and_referral_awards.sql", import.meta.url), "utf8");
const founder = "00000000-0000-0000-0000-000000000001";
const member = "00000000-0000-0000-0000-000000000002";
const team = "00000000-0000-0000-0000-000000000003";
const match = "00000000-0000-0000-0000-000000000004";
const request = "00000000-0000-0000-0000-000000000005";

const events = [
  ["community_suggestions", "community", `insert into community_suggestions (submitter_id,title,details) values ('${member}','Suggestion','Details')`, "community_suggestion", null],
  ["community_bug_reports", "reports", `insert into community_bug_reports (reporter_id,title,details) values ('${member}','Bug','Details')`, "community_bug_report", null],
  ["forum_reports", "reports", `insert into forum_reports (reporter_id,target_type,target_id,reason) values ('${member}','post',42,'Reason')`, "forum_report", null],
  ["staff_cases", "staff_actions", `insert into staff_cases (reported_by,title,report_type,description) values ('${member}','Case','report','Details')`, "staff_case", null],
  ["match_decision_review_requests", "staff_actions", `insert into match_decision_review_requests (team_id,submitted_by,reason) values ('${team}','${member}','Reason')`, "match_decision_review", null],
  ["credit_requests", "requests", `insert into credit_requests (id,user_id,credits,package_key,price_cad) values ('${request}','${member}',100,'pack',5)`, "credit_request", request],
  ["ambassador_applications", "requests", `insert into ambassador_applications (user_id,pitch) values ('${member}','Pitch')`, "ambassador_application", null],
  ["team_name_change_requests", "requests", `insert into team_name_change_requests (id,requested_by,old_name,requested_name,reason) values ('${request}','${member}','Old','New','Reason')`, "team_name_change_request", request],
  ["creator_profile_requests", "requests", `insert into creator_profile_requests (user_id,tier,idea) values ('${member}','basic','Idea')`, "creator_profile_request", null],
  ["staff_site_change_requests", "staff_actions", `insert into staff_site_change_requests (requested_by,description) values ('${member}','Description')`, "staff_site_change_request", null],
  ["tournament_player_disputes", "reports", `insert into tournament_player_disputes (match_id,raised_by,explanation) values ('${match}','${member}','Dispute explanation')`, "tournament_dispute", match],
  ["match_cancellation_requests", "requests", `insert into match_cancellation_requests (match_id,requesting_team_id) values ('${match}','${team}')`, "match_cancellation_request", match],
  ["staff_award_requests", "requests", `insert into staff_award_requests (award_id,requested_by,recipient_id,reason) values (1,'${member}','${member}','Reason')`, "staff_award_request", null],
];

function functionFromMigration(name) {
  const found = emailMigration.match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\$\\$;`));
  assert.ok(found, `missing production email function ${name}`);
  return found[0];
}

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema extensions;
    create schema net;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create table public.profiles (id uuid primary key, username text, role text, email_notifications boolean);
    create table public.app_settings (key text primary key, value text);
    create table public.messages (
      id uuid primary key default gen_random_uuid(), sender_id uuid, recipient_id uuid,
      sender_type text, subject text, body text, message_type text, related_type text,
      related_id uuid, is_read boolean, is_archived boolean
    );
    create table public.test_email_queue (payload jsonb);
    create function net.http_post(url text, body jsonb, headers jsonb)
    returns bigint language plpgsql as $$
    begin
      insert into public.test_email_queue(payload) values (body);
      return 1;
    end;
    $$;
    create table public.teams (id uuid primary key, name text);
    create table public.staff_award_catalog (id bigint primary key, name text);
    create table public.community_suggestions (id bigint generated always as identity, submitter_id uuid, title text, details text);
    create table public.community_bug_reports (id bigint generated always as identity, reporter_id uuid, title text, details text, created_at timestamptz default now());
    create table public.forum_reports (id bigint generated always as identity, reporter_id uuid, target_type text, target_id bigint, reason text);
    create table public.staff_cases (id bigint generated always as identity, reported_by uuid, title text, report_type text, description text);
    create table public.match_decision_review_requests (id bigint generated always as identity, team_id uuid, submitted_by uuid, reason text);
    create table public.credit_requests (id uuid, user_id uuid, credits integer, package_key text, price_cad numeric);
    create table public.ambassador_applications (id bigint generated always as identity, user_id uuid, pitch text);
    create table public.team_name_change_requests (id uuid, requested_by uuid, old_name text, requested_name text, reason text);
    create table public.creator_profile_requests (id bigint generated always as identity, user_id uuid, tier text, idea text);
    create table public.staff_site_change_requests (id bigint generated always as identity, requested_by uuid, description text);
    create table public.tournament_player_disputes (match_id uuid, raised_by uuid, explanation text);
    create table public.match_cancellation_requests (match_id uuid, requesting_team_id uuid);
    create table public.staff_award_requests (id bigint generated always as identity, award_id bigint, requested_by uuid, recipient_id uuid, recipient_team_id uuid, reason text);
    create table public.rate_limit_events (user_id uuid, action text, created_at timestamptz default now());
    insert into auth.users values ('${founder}', 'founder@example.invalid', now()), ('${member}', 'member@example.invalid', now());
    insert into public.profiles values ('${founder}', 'Prime', 'owner', true), ('${member}', 'member', 'member', true);
    insert into public.teams values ('${team}', 'Example team');
    insert into public.staff_award_catalog values (1, 'Example award');
    insert into public.app_settings values ('emails_paused', 'false'), ('email_webhook_url', 'https://example.invalid'), ('email_webhook_secret', 'test-only');
    ${functionFromMigration("gb_emails_paused")}
    ${functionFromMigration("gb_email_on_message")}
    create trigger messages_email_notify after insert on public.messages
      for each row execute function public.gb_email_on_message();
    ${bugMigration.match(/create or replace function public\.gb_submit_bug_finder_report\([\s\S]*?\$\$;/)[0]}
    ${original}
    insert into public.founder_notification_preferences (owner_id, notify_requests) values ('${founder}', false);
    insert into public.messages (recipient_id, subject, body) values ('${founder}', 'Existing message', 'Preserve me');
    ${correction}
  `);
  return db;
}

async function clearOutput(db) {
  await db.exec("delete from public.messages; delete from public.test_email_queue");
}

async function counts(db) {
  return (await db.query("select (select count(*)::int from public.messages) as messages, (select count(*)::int from public.test_email_queue) as emails")).rows[0];
}

test("all Founder events use their production-shaped columns and a single paused-aware email path", async () => {
  const db = await setup();
  try {
    assert.equal((await db.query("select subject from public.messages")).rows[0].subject, "Existing message");
    assert.deepEqual((await db.query("select notify_requests from public.founder_notification_preferences")).rows, [{ notify_requests: false }]);
    await db.exec("update public.founder_notification_preferences set notify_requests = true");
    for (const [table, category, insert, relatedType, relatedId] of events) {
      await clearOutput(db);
      await db.exec(insert);
      assert.deepEqual(await counts(db), { messages: 1, emails: 1 }, table);
      const message = (await db.query("select subject, body, related_type, related_id from public.messages")).rows[0];
      assert.match(message.subject.toLowerCase(), new RegExp(`^\\[${category.replaceAll("_", " ")}\\]`), table);
      assert.equal(message.related_type, relatedType, table);
      assert.equal(message.related_id, relatedId, table);
      if (relatedId === null) assert.match(message.body, /#\d+/, table);
      const payload = (await db.query("select payload from public.test_email_queue")).rows[0].payload;
      assert.equal(payload.type, "message", table);
      assert.equal(payload.subject, message.subject, table);
    }

    await db.exec("update public.app_settings set value = 'true' where key = 'emails_paused'");
    for (const [table, , insert] of events) {
      await clearOutput(db);
      await db.exec(insert);
      assert.deepEqual(await counts(db), { messages: 1, emails: 0 }, `paused: ${table}`);
    }

    await db.exec("update public.app_settings set value = 'false' where key = 'emails_paused'; update public.profiles set email_notifications = false where id = '" + founder + "'");
    for (const [table, , insert] of events) {
      await clearOutput(db);
      await db.exec(insert);
      assert.deepEqual(await counts(db), { messages: 1, emails: 0 }, `email opted out: ${table}`);
    }
  } finally {
    await db.close();
  }
});

test("feedback RPC creates one message and at most one queued email", async () => {
  const db = await setup();
  try {
    await db.exec("update public.founder_notification_preferences set notify_requests = true");
    await db.exec(`select set_config('request.jwt.claim.sub', '${member}', false)`);
    for (const type of ["Suggestion", "Bug Report"]) {
      await clearOutput(db);
      await db.query("select public.gb_submit_community_feedback($1, $2, $3)", [type, "Feedback title", "Feedback details"]);
      assert.deepEqual(await counts(db), { messages: 1, emails: 1 }, type);
    }
    await db.exec("update public.app_settings set value = 'true' where key = 'emails_paused'");
    await clearOutput(db);
    await db.exec("select public.gb_submit_community_feedback('Suggestion', 'Paused title', 'Feedback details')");
    assert.deepEqual(await counts(db), { messages: 1, emails: 0 });
    await assert.rejects(db.exec("select public.gb_submit_community_feedback('Suggestion', 'Fourth title', 'Feedback details')"), /Too many submissions/);
    await assert.rejects(db.exec("select public.gb_submit_community_feedback('Invalid', 'Feedback title', 'Feedback details')"), /allowed length/);
    await db.exec(`delete from public.rate_limit_events; update auth.users set email_confirmed_at = null where id = '${member}'`);
    await clearOutput(db);
    await assert.rejects(db.exec("select public.gb_submit_community_feedback('Bug Report', 'Feedback title', 'Feedback details')"), /Verify your email/);
    assert.deepEqual(await counts(db), { messages: 0, emails: 0 });
  } finally {
    await db.close();
  }
});

test("category and master preferences suppress every matching Founder event", async () => {
  const db = await setup();
  try {
    await db.exec("update public.founder_notification_preferences set notify_requests = true");
    for (const [table, category, insert] of events) {
      await clearOutput(db);
      await db.exec(`update public.founder_notification_preferences set notify_${category} = false`);
      await db.exec(insert);
      assert.deepEqual(await counts(db), { messages: 0, emails: 0 }, `disabled category: ${table}`);
      await db.exec(`update public.founder_notification_preferences set notify_${category} = true`);
    }
    await db.exec("update public.founder_notification_preferences set notify_all = false");
    for (const [table, , insert] of events) {
      await clearOutput(db);
      await db.exec(insert);
      assert.deepEqual(await counts(db), { messages: 0, emails: 0 }, `disabled master: ${table}`);
    }
    await assert.rejects(db.exec("select public.gb_founder_notify_enabled('report')"), /Unknown Founder notification category/);
  } finally {
    await db.close();
  }
});
