import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext, ToolDefinition } from "../types";
import { fetchPublicText } from "./http";
import { runWebSearch } from "./web";
import { refreshProjectIndex } from "../../ai/projectIndex";
import { nextRunAt, validateTimezone } from "../../ai/schedulerTime";
import { createBattlefieldNewsDraft } from "./battlefieldNews";

const ACTIONS = new Set(["web_search", "web_fetch", "project_index_refresh", "local_create_task", "website_check"]);

function requireAdmin(ctx: ToolContext): SupabaseClient {
  if (!ctx.admin) throw new Error("Scheduler backend unavailable.");
  return ctx.admin;
}

function payloadObject(value: unknown): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("payload must be an object.");
  return value as Record<string, unknown>;
}

async function executeTask(ctx: ToolContext, action: string, payload: Record<string, unknown>, runId: string): Promise<unknown> {
  if (action === "web_search") return runWebSearch(ctx, String(payload.query ?? ""), Number(payload.max_results) || 5);
  if (action === "web_fetch") {
    const result = await fetchPublicText(ctx, String(payload.url ?? ""), {}, { checkRobots: true });
    return { url: result.url, status: result.status, contentType: result.contentType, chars: result.body.length };
  }
  if (action === "project_index_refresh") return refreshProjectIndex(requireAdmin(ctx), process.cwd());
  if (action === "website_check") {
    const result = await fetchPublicText(ctx, "https://gamebattles.app/", {}, { checkRobots: false });
    return { url: result.url, status: result.status, chars: result.body.length };
  }
  if (action === "battlefield_weekly_news_draft") return createBattlefieldNewsDraft(ctx, runId);
  if (action === "local_create_task") {
    const admin = requireAdmin(ctx);
    const taskId = `local-${crypto.randomUUID().slice(0, 8)}`;
    const { error } = await admin.from("ai_dev_tasks").insert({
      task_id: taskId,
      description: String(payload.description ?? "Scheduled development task").slice(0, 4000),
      requirements: Array.isArray(payload.requirements) ? (payload.requirements as string[]).slice(0, 30) : [],
      priority: "normal",
      scope: "read, edit, branch, checks, commit-to-dev",
      approval: "auto",
      status: "pending",
      created_by: ctx.identity.userId,
    });
    if (error) throw new Error("Failed to create the scheduled local task.");
    return { taskId, status: "pending" };
  }
  throw new Error("Unsupported scheduled action.");
}

export async function runDueScheduledTasks(
  ctx: ToolContext,
  requestedLimit = 10,
  scope?: "weekly-bf6-news-draft",
) {
  const admin = requireAdmin(ctx);
  const limit = Math.min(50, Math.max(1, Number(requestedLimit) || 10));
  const { data, error } = scope === "weekly-bf6-news-draft"
    ? await admin.rpc("gb_ai_scheduler_claim_weekly_bf6_news", { p_limit: Math.min(1, limit) })
    : await admin.rpc("gb_ai_scheduler_claim_due", { p_limit: limit });
  if (error) throw new Error("Failed to claim scheduled tasks.");
  const results: unknown[] = [];
  for (const row of data ?? []) {
    const task = row as { run_id: string; task_id: string; action: string; payload: Record<string, unknown> };
    let next: string | undefined;
    let result: unknown;
    try {
      ctx.signal.throwIfAborted();
      const { data: taskRecord, error: taskError } = await admin
        .from("ai_scheduled_tasks")
        .select("schedule, timezone, status")
        .eq("id", task.task_id)
        .maybeSingle();
      if (taskError || !taskRecord) throw new Error("Scheduled task settings could not be loaded.");
      if (taskRecord.status !== "active") throw new Error("Scheduled task is no longer active.");
      next = nextRunAt(taskRecord.schedule, new Date(), taskRecord.timezone);
      result = await executeTask(ctx, task.action, task.payload ?? {}, task.run_id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Scheduled task failed.";
      const completion = await admin.rpc("gb_ai_scheduler_complete", {
        p_run: task.run_id,
        p_status: "failed",
        p_error: message,
        p_next_run: next,
      });
      if (completion.error) throw new Error("Scheduled task failed and its terminal status could not be saved.");
      results.push({ runId: task.run_id, action: task.action, ok: false, error: message });
      continue;
    }
    const completion = await admin.rpc("gb_ai_scheduler_complete", {
      p_run: task.run_id, p_status: "done", p_result: result, p_next_run: next,
    });
    if (completion.error) throw new Error("Scheduled task ran, but completion was rejected or could not be saved.");
    results.push({ runId: task.run_id, action: task.action, ok: true, result });
  }
  return { claimed: results.length, results };
}

function summarizeRunResult(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const result = value as Record<string, unknown>;
  if (typeof result.draftId === "string") {
    return {
      draftId: result.draftId,
      game: result.game,
      weekStart: result.weekStart,
      title: result.title,
      status: result.status,
      alreadyExisted: result.alreadyExisted === true,
    };
  }
  return result;
}

export function schedulerTools(): ToolDefinition[] {
  return [
    {
      name: "scheduler_create",
      description: "Create a persistent scheduled GB-AI task. Schedule accepts interval minutes, daily, weekly, monthly or a five-field cron expression.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["name", "schedule", "action"],
        optional: ["timezone", "payload", "max_attempts"],
        types: { name: "string", schedule: "string", action: "string", timezone: "string", payload: "object", max_attempts: "number" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const action = String(args.action);
        if (!ACTIONS.has(action)) throw new Error("Unsupported action.");
        const taskKey = `sched-${crypto.randomUUID().slice(0, 8)}`;
        const timezone = validateTimezone(typeof args.timezone === "string" ? args.timezone : "UTC");
        const next = nextRunAt(String(args.schedule), new Date(), timezone);
        const { data, error } = await admin
          .from("ai_scheduled_tasks")
          .insert({
            task_key: taskKey,
            name: String(args.name).slice(0, 200),
            schedule: String(args.schedule).slice(0, 200),
            timezone,
            action,
            payload: payloadObject(args.payload),
            status: "active",
            next_run_at: next,
            max_attempts: Math.min(10, Math.max(1, Number(args.max_attempts) || 3)),
            created_by: ctx.identity.userId,
          })
          .select("id, task_key, next_run_at")
          .single();
        if (error || !data) throw new Error("Failed to create the scheduled task.");
        return data;
      },
    },
    {
      name: "scheduler_list",
      description: "List persistent scheduled tasks and their next run times.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["status", "limit"], types: { status: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        let query = admin
          .from("ai_scheduled_tasks")
          .select("id, task_key, name, schedule, timezone, action, status, next_run_at, last_run_at, attempts, max_attempts")
          .order("next_run_at", { ascending: true })
          .limit(Math.min(50, Math.max(1, Number(args.limit) || 20)));
        if (typeof args.status === "string" && args.status.trim()) query = query.eq("status", args.status.trim());
        const { data, error } = await query;
        if (error) throw new Error("Failed to list scheduled tasks.");
        return { tasks: data ?? [] };
      },
    },
    {
      name: "scheduler_cancel",
      description: "Cancel a persistent scheduled task.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["task_key"], types: { task_key: "string" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const { data, error } = await admin
          .from("ai_scheduled_tasks")
          .update({ status: "cancelled", updated_at: new Date().toISOString() })
          .eq("task_key", String(args.task_key))
          .select("task_key, status")
          .maybeSingle();
        if (error) throw new Error("Failed to cancel the scheduled task.");
        if (!data) throw new Error("Scheduled task not found.");
        return data;
      },
    },
    {
      name: "scheduler_run_history",
      description: "Review recent scheduled-task runs, including completed and failed Battlefield news drafts.",
      risk: "read",
      approval: "none",
      permission: "founder",
      args: { optional: ["status", "limit"], types: { status: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || 20)));
        let query = admin.from("ai_scheduled_runs")
          .select("id, task_id, status, result, error, created_at, started_at, finished_at")
          .order("created_at", { ascending: false })
          .limit(limit);
        if (typeof args.status === "string" && args.status.trim()) query = query.eq("status", args.status.trim());
        const { data: runs, error } = await query;
        if (error) throw new Error("Scheduled run history could not be loaded.");
        const taskIds = [...new Set((runs ?? []).map((run) => String(run.task_id)))];
        const tasks = taskIds.length
          ? await admin.from("ai_scheduled_tasks").select("id, name, action, task_key").in("id", taskIds)
          : { data: [], error: null };
        if (tasks.error) throw new Error("Scheduled task names could not be loaded.");
        const taskById = new Map((tasks.data ?? []).map((task) => [String(task.id), task]));
        return {
          runs: (runs ?? []).map((run) => ({
            runId: run.id,
            task: taskById.get(String(run.task_id)) ?? null,
            status: run.status,
            result: summarizeRunResult(run.result),
            error: run.error,
            createdAt: run.created_at,
            startedAt: run.started_at,
            finishedAt: run.finished_at,
          })),
        };
      },
    },
    {
      name: "scheduler_run_due",
      description: "Execute all due persistent scheduled tasks once and return their run results. Safe for repeated calls.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { optional: ["limit"], types: { limit: "number" } },
      handler: async (ctx, args) => {
        return runDueScheduledTasks(ctx, Number(args.limit) || 10);
      },
    },
  ];
}