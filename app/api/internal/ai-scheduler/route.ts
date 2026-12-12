import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getSupabaseAdmin } from "@/lib/discordBrain";
import { buildContext } from "@/lib/aiTools";
import { runDueScheduledTasks } from "@/lib/aiTools/adapters/scheduler";
import { redactSecrets } from "@/lib/aiTools/security";
import type { Identity } from "@/lib/aiTools/types";

export const dynamic = "force-dynamic";

function runtimeEnv(): Record<string, unknown> {
  try {
    const { env } = getCloudflareContext();
    return { ...process.env, ...(env as unknown as Record<string, unknown>) };
  } catch {
    return { ...process.env };
  }
}

function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

export async function POST(request: Request) {
  const env = runtimeEnv();
  const secret = env.GATEWAY_INTERNAL_SECRET;
  if (typeof secret !== "string" || secret.length < 32) {
    return Response.json({ error: "scheduler_not_configured" }, { status: 503 });
  }
  if (!secretMatches(request.headers.get("x-gb-scheduler-secret"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = getSupabaseAdmin(env);
  if (!admin) return Response.json({ error: "scheduler_not_configured" }, { status: 503 });
  const identity: Identity = {
    userId: null,
    role: null,
    permissions: [],
    isStaff: false,
    isFounder: false,
    source: "web",
  };
  const { ctx } = buildContext({
    identity,
    admin,
    env,
    runId: `scheduled-${Date.now()}`,
    audit: () => {},
  });
  ctx.signal = request.signal;

  try {
    const result = await runDueScheduledTasks(ctx, 1, "weekly-bf6-news-draft");
    const succeeded = result.results.filter((entry) =>
      typeof entry === "object" && entry !== null && "ok" in entry && entry.ok === true,
    ).length;
    return Response.json({
      claimed: result.claimed,
      succeeded,
      failed: result.claimed - succeeded,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(redactSecrets(error instanceof Error ? error.message : "Scheduled GB-AI execution failed."));
    return Response.json({ error: "scheduler_execution_failed" }, { status: 500 });
  }
}
