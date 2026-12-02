import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getModelConfig,
  isVercelGatewayEndpoint,
  isZeroCostProviderVerified,
  ZERO_COST_INFERENCE_BLOCK_MESSAGE,
  type AiProvider,
} from "./model";

const PROVIDERS: AiProvider[] = ["cloudflare", "openai", "openrouter", "anthropic"];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export class WorkspaceError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function workspaceHistory(client: SupabaseClient, userId: string, requested?: string | null) {
  if (requested && !UUID.test(requested)) throw new WorkspaceError("Invalid conversation id.", 400);
  let query = client.from("ai_conversations").select("id")
    .eq("user_id", userId).gt("expires_at", new Date().toISOString());
  query = requested ? query.eq("id", requested) : query.eq("channel_id", "founder-workspace");
  const { data: conversations, error } = await query.order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error("Conversation storage is unavailable.");
  const conversationId: string | null = conversations?.[0]?.id ?? null;
  if (requested && !conversationId) throw new WorkspaceError("Conversation is unavailable.", 404);
  if (!conversationId) return { conversationId, lastMessageId: 0, messages: [] };
  const result = await client.from("ai_messages").select("id,role,content")
    .eq("conversation_id", conversationId).in("role", ["user", "assistant"])
    .order("id", { ascending: false }).limit(20);
  if (result.error) throw new Error("Conversation history is unavailable.");
  return {
    conversationId,
    lastMessageId: result.data?.[0]?.id ?? 0,
    messages: (result.data ?? []).reverse().map(({ role, content }) => ({
      role: role as "user" | "assistant", content: String(content),
    })),
  };
}

export async function runtimeModel(client: SupabaseClient, env: Record<string, unknown>) {
  const { data, error } = await client.from("ai_runtime_config").select("provider,model,revision,cloud_enabled,cloud_heartbeat_at").eq("singleton", true).single();
  if (error || !data) throw new Error("Shared model settings are unavailable. Apply the shared AI workspace migration.");
  const configured = getModelConfig(env);
  const next = { ...env };
  let blocked: string | null = null;
  if (data.provider) {
    if (!PROVIDERS.includes(data.provider) || typeof data.model !== "string") throw new Error("Invalid shared model settings.");
    next.AI_PROVIDER = data.provider;
    next.AI_MODEL = data.model;
    if (data.provider !== configured.provider) {
      delete next.AI_BASE_URL;
      delete next.AI_API_KEY;
    }
  }
  const selection = getModelConfig(next);
  if (isVercelGatewayEndpoint(selection.baseUrl)) {
    blocked = "Vercel AI Gateway is disabled to prevent unexpected usage charges. No inference request was sent.";
  } else if (!isZeroCostProviderVerified(selection.provider)) {
    blocked = ZERO_COST_INFERENCE_BLOCK_MESSAGE;
  }
  return {
    env: next,
    blocked,
    settings: { provider: data.provider, model: data.model, revision: data.revision },
    active: { provider: selection.provider, model: selection.model, configured: selection.configured && !blocked },
    cloud: { enabled: data.cloud_enabled === true, heartbeat: data.cloud_heartbeat_at ?? null },
    providers: PROVIDERS.map((provider) => {
      const candidate: Record<string, unknown> = { ...env, AI_PROVIDER: provider };
      if (provider !== configured.provider) {
        delete candidate.AI_BASE_URL;
        delete candidate.AI_API_KEY;
      }
      const config = getModelConfig(candidate);
      const verified = isZeroCostProviderVerified(provider);
      return { provider, configured: config.configured && verified, freeVerified: verified };
    }),
  };
}

export async function workspaceStatus(client: SupabaseClient | null) {
  if (!client) {
    console.error("GB-AI workspace task status requires service configuration.");
    return { error: "Task status is unavailable. No successful execution is being claimed." };
  }
  const [tasks, scheduled] = await Promise.all([
    client.from("ai_dev_tasks").select("task_id,description,status,version,updated_at")
      .order("updated_at", { ascending: false }).limit(8),
    client.from("ai_scheduled_tasks").select("name,status,next_run_at,last_run_at,attempts,max_attempts")
      .order("next_run_at", { ascending: true }).limit(12),
  ]);
  if (tasks.error || scheduled.error) {
    console.error("GB-AI workspace task status could not be loaded.");
    return { error: "Task status is unavailable. No successful execution is being claimed." };
  }
  return { tasks: tasks.data, scheduled: scheduled.data };
}
