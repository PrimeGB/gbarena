import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildGbAiConversation, isRecord, parseGbAiContext, parseGbAiMessages } from "@/lib/gbAi";
import {
  createModelClient,
  isZeroCostProviderVerified,
  ZERO_COST_INFERENCE_BLOCK_MESSAGE,
} from "@/lib/ai/model";
import { getProjectContext } from "@/lib/ai/projectContext";
import { buildAiSystemPrompt, formatAiReference, formatToolCatalog, AI_AGENT_TOOL_INSTRUCTIONS } from "@/lib/aiPrompt";
import { runAgentLoop, buildContext, buildRegistry, listSpecialistNames, resolveIdentity } from "@/lib/aiTools";
import type { AgentProgress } from "@/lib/aiTools/agentLoop";
import { logAiActivity, recallKnowledge } from "@/lib/aiMemory";
import { runtimeModel, workspaceHistory, workspaceStatus, WorkspaceError } from "@/lib/ai/workspace";
import { inspectDiscordConnection, registerDiscordCommands } from "@/lib/discord";

export const dynamic = "force-dynamic";
const WORKER_ENDPOINT = "https://gbarena.kyle-mccutcheon58.workers.dev/api/staff/gb-ai";

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function hasSetting(env: Record<string, unknown>, key: string): boolean {
  const value = env[key];
  return typeof value === "string" && value.trim().length > 0;
}

function adminClient(env: Record<string, unknown>): SupabaseClient | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (typeof url !== "string" || typeof key !== "string" || !url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function handle(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) {
    return failure("Sign in to use GB-AI.", 401);
  }
  const wantsStream = request.method === "POST" && request.headers.get("accept")?.includes("application/x-ndjson");
  const discordAction = new URL(request.url).searchParams.get("discord");
  try {
    if (process.env.VERCEL_ENV && process.env.GB_AI_USE_WORKER === "1") {
      if (request.method === "POST" && discordAction !== "sync" && !isZeroCostProviderVerified("cloudflare")) {
        return failure(ZERO_COST_INFERENCE_BLOCK_MESSAGE, 503);
      }
      const response = await fetch(WORKER_ENDPOINT + new URL(request.url).search, {
        method: request.method,
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          ...(wantsStream ? { Accept: "application/x-ndjson" } : {}),
        },
        body: request.method !== "GET" ? await readBody(request) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(55000),
        cache: "no-store",
      });
      if (wantsStream && response.headers.get("content-type")?.includes("application/x-ndjson")) {
        return new Response(response.body, {
          status: response.status, headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
        });
      }
      const payload: unknown = await response.json();
      if (!isRecord(payload)) throw new Error("Invalid GB-AI upstream response.");
      return Response.json(payload, {
        status: response.status, headers: { "Cache-Control": "no-store" },
      });
    }

    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    const { data: { user }, error: userError } = await client.auth.getUser(authorization.slice(7));
    if (userError || !user) return failure("Your session expired. Sign in again.", 401);
    const [profile, portal] = await Promise.all([
      client.from("profiles").select("role").eq("id", user.id).maybeSingle(),
      client.rpc("staff_has_portal_access"),
    ]);
    if (profile.error || portal.error) {
      console.error("GB-AI Founder authorization lookup failed.");
      return failure("Founder access could not be checked.", 503);
    }
    if (profile.data?.role !== "owner" || portal.data !== true) {
      return failure("GB-AI is available only to Founders with staff access.", 403);
    }

    let env: Record<string, unknown> = process.env;
    try {
      const context = getCloudflareContext();
      env = { ...process.env, ...(context.env as unknown as Record<string, unknown>) };
    } catch {
      /* not on Cloudflare (Vercel-native): process.env is the runtime env */
    }
    if ((discordAction === "status" && request.method === "GET") ||
        (discordAction === "sync" && request.method === "POST")) {
      const token = env.DISCORD_BOT_TOKEN;
      if (typeof token !== "string" || !token.trim()) {
        return failure("Discord bot authentication is not configured in this runtime.", 503);
      }
      const limiter = env.DISCORD_AI_LIMIT as { limit?: (options: { key: string }) => Promise<{ success: boolean }> } | undefined;
      if (!limiter?.limit) return failure("Discord connection checks are unavailable without rate limiting.", 503);
      if (!(await limiter.limit({ key: `discord-ops:${user.id}` })).success) {
        return failure("Too many Discord connection checks. Please wait.", 429);
      }
      try {
        const status = await inspectDiscordConnection(token);
        if (discordAction === "sync") {
          await registerDiscordCommands(token);
          return Response.json(await inspectDiscordConnection(token), { headers: { "Cache-Control": "no-store" } });
        }
        return Response.json(status, { headers: { "Cache-Control": "no-store" } });
      } catch (error) {
        const safeErrors = [
          "The Discord bot does not match the configured application.",
          "Discord returned invalid server information.",
          "Discord returned invalid role permissions.",
          "Discord server permissions are incomplete.",
          "Discord returned invalid channel permissions.",
          "Discord returned an invalid permission override.",
          "Discord API is unreachable or timed out.",
          "Discord bot token format is invalid.",
        ];
        const message = error instanceof Error && (safeErrors.includes(error.message) ||
          /^Discord (?:connection check|command registration) failed \(\d{3}\)\.$/.test(error.message))
          ? error.message : "Discord connection or command synchronization failed.";
        console.error(message);
        return failure(message, 502);
      }
    }
    const runtime = await runtimeModel(client, env);
    const envRecord = runtime.env;
    if (!runtime.blocked && !envRecord.AI_MODEL) {
      const { discoverStrongestModel } = await import("@/lib/ai/model");
      envRecord.AI_MODEL = await discoverStrongestModel(envRecord);
    }
    const model = createModelClient(envRecord);
    const admin = adminClient(envRecord);

    const overview = await client.rpc("owner_dashboard_overview");
    const context = parseGbAiContext(overview.data);
    if (overview.error || !context) {
      console.error("GB-AI site overview could not be loaded.");
      return failure("Live site context could not be loaded. Please retry.", 503);
    }
    if (request.method === "GET") {
      const history = await workspaceHistory(client, user.id, new URL(request.url).searchParams.get("conversationId"));
      const heartbeat = typeof runtime.cloud.heartbeat === "string" ? Date.parse(runtime.cloud.heartbeat) : Number.NaN;
      const heartbeatAge = Date.now() - heartbeat;
      const referenceWorkerState = !runtime.cloud.enabled ? "disabled"
        : Number.isFinite(heartbeat) && heartbeatAge >= 0 && heartbeatAge < 120000 ? "online" : "configured";
      const specialistName = (id: string) => id.split("_").map((part) => part[0].toUpperCase() + part.slice(1)).join(" ");
      const capabilities = {
        agents: [
          ...listSpecialistNames().map((id) => ({
            id, name: specialistName(id), kind: "on_demand" as const,
            state: runtime.active.configured ? "available" as const : "blocked" as const,
            detail: "Runs on demand using the shared model; it is not a separate always-running agent.",
          })),
          {
            id: "public_reference_worker", name: "Public reference worker", kind: "background" as const,
            state: referenceWorkerState,
            detail: runtime.cloud.enabled
              ? `Periodic public research only; it does not edit code or run inference. ${Number.isFinite(heartbeat) ? `Last heartbeat: ${new Date(heartbeat).toISOString()}.` : "No heartbeat has been recorded."}`
              : "Disabled; no background research is running.",
          },
        ],
        tools: buildRegistry().list(),
        connections: [
          { name: "GameBattles data and conversation history", state: "connected", detail: "Founder site data and conversation history loaded successfully." },
          {
            name: "Protected inference route",
            state: runtime.active.configured ? "configured" : "disabled",
            detail: runtime.active.configured
              ? `${runtime.active.provider} / ${runtime.active.model} is selected. Loading this inventory sends no inference request.`
              : "No verified zero-cost inference provider is enabled.",
          },
          { name: "Public page reader", state: "available", detail: "Registered to read public pages on demand." },
          {
            name: "Web search",
            state: "available",
            detail: "Free DuckDuckGo public search is available without an API key; it is rate-limited. Loading this inventory sends no search request.",
          },
          {
            name: "Discord bot",
            state: hasSetting(envRecord, "DISCORD_BOT_TOKEN") ? "configured" : "needs_connection",
            detail: "Configuration presence only; no Discord request is made here.",
          },
          {
            name: "Vercel deployment tools",
            state: hasSetting(envRecord, "VERCEL_TOKEN") && hasSetting(envRecord, "VERCEL_PROJECT_ID") ? "configured" : "needs_connection",
            detail: "Configuration presence only; deployments still require the registered approval flow.",
          },
          {
            name: "Cloudflare account tools",
            state: hasSetting(envRecord, "CLOUDFLARE_API_TOKEN") && hasSetting(envRecord, "CLOUDFLARE_ACCOUNT_ID") ? "configured" : "needs_connection",
            detail: "Configuration presence only; no Cloudflare API request is made here.",
          },
          {
            name: "Private local task handoff",
            state: hasSetting(envRecord, "LOCAL_AGENT_TOKEN") ? "configured" : "needs_connection",
            detail: "Configuration does not prove a local worker is online; check its heartbeat with the worker-status tool.",
          },
          {
            name: "Repository and terminal executor",
            state: "disabled",
            detail: "Not registered until isolated executor safety is independently verified.",
          },
        ],
      };
      return Response.json({
        connected: runtime.active.configured, context, model: model.config.provider,
        ...history, runtime: { ...runtime, env: undefined }, status: await workspaceStatus(admin), capabilities,
      }, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (request.method === "PATCH") {
      let payload: unknown;
      try { payload = JSON.parse(await readBody(request)); }
      catch (error) {
        if (error instanceof RangeError) throw error;
        return failure("Model settings must be valid JSON.", 400);
      }
      if (!isRecord(payload) || !Number.isSafeInteger(payload.revision) ||
          Number(payload.revision) < 1 || Number(payload.revision) >= 2147483647 ||
          !((payload.provider === null && payload.model === null) ||
            (typeof payload.provider === "string" && typeof payload.model === "string" &&
             /^[A-Za-z0-9_@./:-]{1,160}$/.test(payload.model) &&
             runtime.providers.some((p) => p.provider === payload.provider && p.configured && p.freeVerified)))) {
        return failure("Choose a configured, verified zero-charge provider and model, or restore the existing configuration.", 400);
      }
      const { data, error } = await client.from("ai_runtime_config").update({
        provider: payload.provider, model: payload.model, revision: Number(payload.revision) + 1,
        updated_at: new Date().toISOString(),
      }).eq("singleton", true).eq("revision", payload.revision).select("revision").maybeSingle();
      if (error) return failure("Model settings could not be saved.", 503);
      if (!data) return failure("Model settings changed. Refresh and retry.", 409);
      return Response.json({ saved: true, revision: data.revision }, { headers: { "Cache-Control": "no-store" } });
    }
    if (runtime.blocked) return failure(runtime.blocked, 503);
    if (!model.config.configured) {
      return failure(`GB-AI model is not configured. ${model.config.missing.join(" ")}`, 503);
    }
    const limiter = (envRecord.DISCORD_AI_LIMIT ?? envRecord.AI_LIMIT) as
      | { limit?: (options: { key: string }) => Promise<{ success: boolean }> }
      | undefined;
    if (limiter?.limit) {
      const { success } = await limiter.limit({ key: user.id });
      if (!success) return failure("GB-AI is receiving too many requests. Please wait.", 429);
    }

    const body = await readBody(request);
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return failure("The conversation request is not valid JSON.", 400);
    }
    const messages = isRecord(payload) ? parseGbAiMessages(payload.messages) : null;
    if (!messages) return failure("Enter a question of up to 2,000 characters with valid conversation history.", 400);
    const requestedConversation = isRecord(payload) ? payload.conversationId : undefined;
    if (requestedConversation != null && typeof requestedConversation !== "string") return failure("Invalid conversation id.", 400);
    const history = requestedConversation
      ? await workspaceHistory(client, user.id, requestedConversation)
      : { conversationId: null, lastMessageId: 0, messages: [] };
    const question = messages[messages.length - 1].content;
    const reference = await recallKnowledge(question, 6, client);

    const identity = await resolveIdentity({ admin, userClient: client, userId: user.id, source: "web" });
    const runId = `web-${user.id}`.slice(0, 64);
    const audit = (action: string, detail: Record<string, unknown>) => {
      if (admin) logAiActivity(admin, { actorId: user.id, source: "web", action, detail }).catch(() => {
        console.error("GB-AI activity audit could not be saved.");
      });
    };
    const { registry, ctx: toolCtx } = buildContext({
      identity,
      admin,
      env: envRecord,
      runId,
      confirmedRequestId: /^confirm\s+([A-Za-z0-9_-]{1,64})$/i.exec(question.trim())?.[1] ?? null,
      audit,
    });

    const projectContext = await getProjectContext(envRecord, admin);
    const system = `${buildAiSystemPrompt(formatAiReference(reference), projectContext)}\n\n${AI_AGENT_TOOL_INSTRUCTIONS}\n\n${formatToolCatalog(registry.list())}`;
    const turns = history.conversationId ? buildGbAiConversation(history.messages, question) : messages;

    const run = async (onProgress?: (progress: AgentProgress) => void) => {
      const { reply, trace } = await runAgentLoop({
        model,
        messages: [{ role: "system", content: system }, ...turns],
        registry,
        ctx: toolCtx,
        onProgress,
      });
      const answer = reply.trim();
      if (!answer) throw new Error("The model returned no answer.");
      toolCtx.signal.throwIfAborted();
      const saved = await client.rpc("gb_ai_workspace_append", {
        p_conversation: history.conversationId, p_expected: history.lastMessageId,
        p_question: question, p_answer: answer.slice(0, 8000),
      });
      if (saved.error || !isRecord(saved.data) || typeof saved.data.conversationId !== "string") {
        if (saved.error?.message?.includes("Conversation changed")) {
          throw new WorkspaceError("Conversation changed in another session. Reload before sending again.", 409);
        }
        throw new Error("The reply could not be saved. Conversation storage may have changed.");
      }
      return {
        answer: answer.slice(0, 8000),
        conversationId: saved.data.conversationId,
        context,
        trace: trace.map((t) => ({ name: t.name, ok: t.ok, risk: t.risk, error: t.error })),
      };
    };

    if (!wantsStream) return Response.json(await run(), { headers: { "Cache-Control": "no-store" } });

    const controller = new AbortController();
    const abort = () => controller.abort();
    if (request.signal.aborted) abort();
    else request.signal.addEventListener("abort", abort, { once: true });
    toolCtx.signal = controller.signal;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        const emit = (event: object) => {
          if (!controller.signal.aborted) streamController.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };
        void (async () => {
          try {
            emit({ type: "started" });
            const result = await run(emit);
            emit({ type: "result", ...result });
          } catch (error: unknown) {
            if (!controller.signal.aborted) {
              console.error("GB-AI streaming request failed.", error instanceof Error ? error.name : "UnknownError");
              emit({ type: "error", error: error instanceof WorkspaceError ? error.message : "GB-AI could not respond. Please retry or check the model configuration." });
            }
          } finally {
            request.signal.removeEventListener("abort", abort);
            if (streamController.desiredSize !== null) streamController.close();
          }
        })();
      },
      cancel() {
        abort();
        request.signal.removeEventListener("abort", abort);
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (error: unknown) {
    if (error instanceof WorkspaceError) return failure(error.message, error.status);
    if (error instanceof RangeError) return failure("The conversation request is too large.", 413);
    console.error("GB-AI request failed.", error instanceof Error ? error.name : "UnknownError");
    return failure("GB-AI could not respond. Please retry or check the model configuration.", 502);
  }
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 40000) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 40000) {
        await reader.cancel();
        throw new RangeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;