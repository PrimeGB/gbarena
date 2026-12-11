import type { SupabaseClient } from "@supabase/supabase-js";

/*
  GameBattles AI Brain — memory helpers (browser-safe).

  Calls without an explicitly supplied client lazily load the shared anon client
  so Row Level Security is always enforced. These helpers never use the service
  role by default or bypass RLS. Staff-only operations (saveKnowledge,
  recallKnowledge) are additionally gated inside SECURITY DEFINER RPCs via
  has_staff_permission.

  Logging (logAiActivity) requires an explicitly supplied authorized client
  (e.g. a server-side service-role client). The browser client is never used for
  logging because gb_ai_log is not granted to `authenticated` and fails closed.
*/

export type AiKnowledgeCategory =
  | "rules"
  | "ladders"
  | "tournaments"
  | "teams"
  | "matches"
  | "staff"
  | "site"
  | "policy";

export type AiConversationSource = "web" | "discord";

export type AiMessageRole = "system" | "user" | "assistant" | "tool";

export interface AiKnowledgeResult {
  id: string;
  category: string;
  title: string;
  content: string;
  score: number;
}

export interface AiContextMessage {
  role: string;
  content: string;
  created_at: string;
}

export interface SaveKnowledgeInput {
  category: AiKnowledgeCategory;
  title: string;
  content: string;
  source?: string | null;
}

export interface CreateConversationInput {
  userId: string;
  source: AiConversationSource;
  channelId?: string | null;
  title?: string | null;
}

export interface SaveMessageInput {
  conversationId: string;
  role: AiMessageRole;
  content: string;
  tokens?: number | null;
}

export interface LogActivityInput {
  actorId: string | null;
  source: string;
  action: string;
  detail?: Record<string, unknown>;
}

const MAX_QUERY_LENGTH = 512;
const MAX_CONTENT_LENGTH = 20000;

async function getDefaultClient(): Promise<SupabaseClient> {
  const { supabase } = await import("@/lib/supabase");
  return supabase;
}

function safeError(context: string, error: unknown): Error {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : undefined;
  const message = code ? `${context} (${code}).` : `${context}.`;
  return new Error(message);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export async function saveKnowledge(
  input: SaveKnowledgeInput,
  client?: SupabaseClient,
): Promise<string> {
  const title = input.title.trim().slice(0, 300);
  const content = input.content.trim().slice(0, MAX_CONTENT_LENGTH);
  if (!title || !content) throw new Error("Knowledge title and content are required.");

  const database = client ?? await getDefaultClient();
  const { data, error } = await database.rpc("gb_ai_remember", {
    p_category: input.category,
    p_title: title,
    p_content: content,
    p_source: input.source ?? null,
  });
  if (error) throw safeError("Failed to save AI knowledge", error);
  if (typeof data !== "string") throw new Error("Failed to save AI knowledge.");
  return data;
}

export async function recallKnowledge(
  query: string,
  limit = 8,
  client?: SupabaseClient,
): Promise<AiKnowledgeResult[]> {
  const trimmed = query.trim().slice(0, MAX_QUERY_LENGTH);
  if (!trimmed) return [];

  const database = client ?? await getDefaultClient();
  const { data, error } = await database.rpc("gb_ai_recall", {
    p_query: trimmed,
    p_limit: clamp(limit, 1, 50),
  });
  if (error) throw safeError("Failed to recall AI knowledge", error);
  if (!Array.isArray(data)) return [];

  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id),
      category: String(r.category),
      title: String(r.title),
      content: String(r.content),
      score: typeof r.score === "number" ? r.score : 0,
    };
  });
}

export async function createConversation(
  input: CreateConversationInput,
  client?: SupabaseClient,
): Promise<string> {
  if (!input.userId) throw new Error("A user id is required to create a conversation.");

  const database = client ?? await getDefaultClient();
  const { data, error } = await database
    .from("ai_conversations")
    .insert({
      user_id: input.userId,
      source: input.source,
      channel_id: input.channelId ?? null,
      title: input.title ?? null,
    })
    .select("id")
    .single();
  if (error) throw safeError("Failed to create AI conversation", error);
  if (!data?.id) throw new Error("Failed to create AI conversation.");
  return String(data.id);
}

export async function saveMessage(
  input: SaveMessageInput,
  client?: SupabaseClient,
): Promise<void> {
  const content = input.content.trim().slice(0, MAX_CONTENT_LENGTH);
  if (!input.conversationId || !content) {
    throw new Error("A conversation id and message content are required.");
  }

  const database = client ?? await getDefaultClient();
  const { error } = await database.from("ai_messages").insert({
    conversation_id: input.conversationId,
    role: input.role,
    content,
    tokens: input.tokens ?? null,
  });
  if (error) throw safeError("Failed to save AI message", error);
}

export async function getConversationContext(
  conversationId: string,
  limit = 20,
  client?: SupabaseClient,
): Promise<AiContextMessage[]> {
  if (!conversationId) return [];

  const database = client ?? await getDefaultClient();
  const { data, error } = await database.rpc("gb_ai_conversation_context", {
    p_conversation: conversationId,
    p_limit: clamp(limit, 1, 100),
  });
  if (error) throw safeError("Failed to load AI conversation context", error);
  if (!Array.isArray(data)) return [];

  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      role: String(r.role),
      content: String(r.content),
      created_at: String(r.created_at),
    };
  });
}

export async function logAiActivity(
  client: SupabaseClient,
  input: LogActivityInput,
): Promise<void> {
  const { error } = await client.rpc("gb_ai_log", {
    p_actor: input.actorId,
    p_source: input.source,
    p_action: input.action,
    p_detail: input.detail ?? {},
  });
  if (error) throw safeError("Failed to log AI activity", error);
}