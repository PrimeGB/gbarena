import { createClient } from "@supabase/supabase-js";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  createConversation,
  getConversationContext,
  logAiActivity,
  recallKnowledge,
  saveMessage,
} from "@/lib/aiMemory";
import { buildAiSystemPrompt, formatAiReference, formatToolCatalog, AI_AGENT_TOOL_INSTRUCTIONS } from "@/lib/aiPrompt";
import { createModelClient } from "@/lib/ai/model";
import { getProjectContext } from "@/lib/ai/projectContext";
import { runAgentLoop, buildContext, resolveIdentity, createRunController, cancelRun, releaseRun } from "@/lib/aiTools";
import { redactSecrets } from "@/lib/aiTools/security";
import { buildToolSpecs } from "@/lib/ai/ai-tools";
import { runtimeModel, workspaceHistory } from "@/lib/ai/workspace";

/*
  GameBattles AI Agent — web endpoint.

  Staff-only (has_staff_permission('staff_access')). Resolves identity from the
  authoritative account, builds the central tool registry, and runs the agent loop.
  Every tool invocation is permission-checked, approval-gated, argument-validated,
  timeout-bounded, sanitized and audited inside the registry. Founder-only and
  double-confirm actions are enforced server-side. The shared model client supports
  Vercel configuration and optional Cloudflare bindings. Run cancellation is
  cooperative and scoped to the authenticated user within the serving instance.
*/

declare global {
  interface CloudflareEnv {
    AI?: {
      run(model: string, inputs: {
        messages: { role: string; content: string }[];
        max_tokens: number;
      }): Promise<{ response?: string }>;
    };
    DISCORD_AI_LIMIT?: {
      limit(options: { key: string }): Promise<{ success: boolean }>;
    };
  }
}

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16384;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_RECALL = 6;
const MAX_CONTEXT = 20;

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (!request.headers.get("content-length") || contentLength > MAX_BODY_BYTES) {
    return Response.json({ error: "Request is too large." }, { status: 413 });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return Response.json({ error: "Request is too large." }, { status: 413 });
  }

  let payload: { message?: unknown; conversationId?: unknown; confirmRequestId?: unknown; runId?: unknown; cancelRunId?: unknown };
  try {
    payload = JSON.parse(raw) as typeof payload;
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const cancelling = typeof payload.cancelRunId === "string" && payload.cancelRunId.length > 0;
  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  if (!cancelling && (!message || message.length > MAX_MESSAGE_LENGTH)) {
    return Response.json({ error: `Enter a message between 1 and ${MAX_MESSAGE_LENGTH} characters.` }, { status: 400 });
  }
  const requestedConversation =
    typeof payload.conversationId === "string" && payload.conversationId.length > 0 ? payload.conversationId : null;
  const confirmRequestId =
    typeof payload.confirmRequestId === "string" && payload.confirmRequestId.length > 0
      ? payload.confirmRequestId.slice(0, 64)
      : null;
  const runId =
    typeof payload.runId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(payload.runId)
      ? payload.runId
      : crypto.randomUUID();

  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return Response.json({ error: "Sign in to use GB-AI." }, { status: 401 });
  if (process.env.VERCEL_ENV && process.env.GB_AI_USE_WORKER === "1") {
    try {
      const endpoint = "https://gbarena.kyle-mccutcheon58.workers.dev/api/ai";
      const upstream = await fetch(endpoint, {
        method: "POST", redirect: "error", cache: "no-store",
        headers: {
          Authorization: `Bearer ${token}`, "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(raw)), Origin: new URL(endpoint).origin,
        },
        body: raw,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
      });
      if (!upstream.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Invalid shared AI upstream response.");
      }
      return new Response(upstream.body, {
        status: upstream.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    } catch {
      console.error("GB-AI shared Worker request failed.");
      return Response.json({ error: "The shared AI service is unavailable." }, { status: 503 });
    }
  }

  let env: Record<string, unknown> = process.env;
  try {
    const context = getCloudflareContext();
    env = { ...process.env, ...context.env };
  } catch {
    /* Vercel-native: process.env is the runtime env */
  }
  const url = typeof env.NEXT_PUBLIC_SUPABASE_URL === "string" ? env.NEXT_PUBLIC_SUPABASE_URL : undefined;
  const anonKey = typeof env.NEXT_PUBLIC_SUPABASE_ANON_KEY === "string" ? env.NEXT_PUBLIC_SUPABASE_ANON_KEY : undefined;
  if (!url || !anonKey) {
    console.error("GB-AI web: Supabase settings are missing.");
    return Response.json({ error: "GB-AI is unavailable." }, { status: 503 });
  }

  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const serviceKey = typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY : undefined;
  const admin = serviceKey
    ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;

  const { data: userData, error: userError } = await client.auth.getUser(token);
  const user = userData.user;
  if (userError || !user) return Response.json({ error: "Sign in to use GB-AI." }, { status: 401 });

  const identity = await resolveIdentity({ admin, userClient: client, userId: user.id, source: "web" });
  if (!identity.isStaff) return Response.json({ error: "GB-AI is limited to staff." }, { status: 403 });
  if (cancelling) {
    if (typeof payload.cancelRunId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(payload.cancelRunId)) {
      return Response.json({ error: "Invalid run id." }, { status: 400 });
    }
    return Response.json({ cancelled: cancelRun(`web:${user.id}:${payload.cancelRunId}`) });
  }
  const runKey = `web:${user.id}:${runId}`;

  const limiter = (env as { DISCORD_AI_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> } }).DISCORD_AI_LIMIT;
  if (limiter) {
    try {
      const { success } = await limiter.limit({ key: `gb-ai-web:${user.id}` });
      if (!success) {
        return Response.json({ error: "Please wait a minute before asking another question." }, { status: 429 });
      }
    } catch {
      console.error("GB-AI web: rate limiter failed.");
      return Response.json({ error: "Please try again shortly." }, { status: 429 });
    }
  }

  let envRecord: Record<string, unknown>;
  try {
    const runtime = await runtimeModel(client, env);
    if (runtime.blocked) return Response.json({ error: runtime.blocked }, { status: 503 });
    envRecord = runtime.env;
  } catch {
    console.error("GB-AI web: shared model settings could not be loaded.");
    return Response.json({ error: "Shared AI settings are unavailable." }, { status: 503 });
  }
  if (!envRecord.AI_MODEL) {
    const { discoverStrongestModel } = await import("@/lib/ai/model");
    envRecord.AI_MODEL = await discoverStrongestModel(envRecord);
  }
  const model = createModelClient(envRecord);
  if (!model.config.configured) {
    console.error("GB-AI web: model not configured.", model.config.missing.join(" "));
    return Response.json({ error: `GB-AI is not configured. ${model.config.missing.join(" ")}` }, { status: 503 });
  }

  const audit = (action: string, detail: Record<string, unknown>) => {
    if (admin) logAiActivity(admin, { actorId: user.id, source: "web", action, detail }).catch(() => {});
  };

  let controller: AbortController | undefined;
  try {
    let conversationId = requestedConversation;
    let history;
    let lastMessageId = 0;
    if (identity.isFounder) {
      const workspace = await workspaceHistory(client, user.id, conversationId);
      conversationId = workspace.conversationId;
      history = workspace.messages;
      lastMessageId = workspace.lastMessageId;
    } else if (conversationId) {
      const { data: owned, error: ownershipError } = await client.from("ai_conversations").select("id")
        .eq("id", conversationId).eq("user_id", user.id).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (ownershipError) throw new Error("Conversation ownership could not be checked.");
      if (!owned) return Response.json({ error: "Conversation not found." }, { status: 404 });
    } else {
      conversationId = await createConversation({ userId: user.id, source: "web", title: message.slice(0, 80) }, client);
    }

    if (!identity.isFounder && conversationId) history = await getConversationContext(conversationId, MAX_CONTEXT, client);
    if (!history) throw new Error("Conversation history is unavailable.");
    const reference = await recallKnowledge(message, MAX_RECALL, client);
    const referenceText = formatAiReference(reference);

    if (!identity.isFounder && conversationId) await saveMessage({ conversationId, role: "user", content: message }, client);

    const turns = history
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    const { registry, ctx: toolCtx } = buildContext({
      identity,
      admin,
      env: envRecord,
      runId,
      confirmedRequestId: confirmRequestId,
      audit,
    });
    controller = createRunController(runKey);
    toolCtx.signal = controller.signal;

    const projectContext = await getProjectContext(envRecord, admin);
    const toolSpecs = buildToolSpecs(registry);
    const system = `${buildAiSystemPrompt(referenceText, projectContext)}\n\n${AI_AGENT_TOOL_INSTRUCTIONS}\n\n${formatToolCatalog(registry.list())}`;

    const { reply, trace } = await runAgentLoop({
      model,
      messages: [{ role: "system", content: system }, ...turns, { role: "user", content: message }],
      registry,
      ctx: toolCtx,
    });
    releaseRun(runKey, controller);

    controller.signal.throwIfAborted();
    if (identity.isFounder) {
      const saved = await client.rpc("gb_ai_workspace_append", {
        p_conversation: conversationId, p_expected: lastMessageId,
        p_question: message, p_answer: reply,
      });
      if (saved.error || !saved.data) throw new Error("Shared conversation changed or could not be saved.");
      conversationId = saved.data.conversationId;
    }
    if (admin) {
      try {
        if (!identity.isFounder && conversationId) await saveMessage({ conversationId, role: "assistant", content: reply }, admin);
        void audit("chat", { conversationId, recalled: reference.length, tools: trace.map((t) => t.name) });
      } catch (error) {
        console.error("GB-AI web persistence failed:", redactSecrets(error instanceof Error ? error.message : "unknown error"));
      }
    }

    return Response.json({
      reply,
      conversationId,
      runId,
      trace: trace.map((t) => ({ name: t.name, ok: t.ok, risk: t.risk, error: t.error })),
      toolCount: toolSpecs.length,
    });
  } catch (error) {
    if (controller) releaseRun(runKey, controller);
    console.error("GB-AI web failed:", redactSecrets(error instanceof Error ? error.message : "unknown error"));
    return Response.json({ error: "GB-AI could not complete that. Please try again later." }, { status: 500 });
  }
}