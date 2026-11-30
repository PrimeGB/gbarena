import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  DISCORD_AI_MODEL, DISCORD_APPLICATION_ID, discordCommandAction, discordMessage,
  discordReply, parseDiscordInteraction, registerDiscordCommands, verifyDiscordSignature,
} from "@/lib/discord";
import {
  createConversation,
  getConversationContext,
  logAiActivity,
  recallKnowledge,
  saveMessage,
  type AiContextMessage,
  type AiKnowledgeResult,
} from "@/lib/aiMemory";
import { buildAiSystemPrompt, formatAiReference, formatToolCatalog, AI_AGENT_TOOL_INSTRUCTIONS } from "@/lib/aiPrompt";
import { runAgent, buildContext, resolveIdentity, createRunController, releaseRun } from "@/lib/aiTools";
import { redactSecrets } from "@/lib/aiTools/security";

declare global {
  interface CloudflareEnv {
    DISCORD_BOT_TOKEN?: string;
    AI?: {
      run(model: typeof DISCORD_AI_MODEL, inputs: {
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

/*
  Discord uses a server-side service-role client (never exposed). The service role
  cannot pass the auth.uid()-based staff gate inside gb_ai_recall, so recall falls
  back to active knowledge only. Identity is resolved from the linked GameBattles
  account; the same central registry, permissions and approvals as web are used.
*/
function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function resolveDiscordUserId(admin: SupabaseClient, discordUserId: string): Promise<string | null> {
  const { data } = await admin
    .from("profile_linked_ids")
    .select("user_id")
    .eq("service", "discord")
    .eq("account_id", discordUserId)
    .maybeSingle();
  return data?.user_id ?? null;
}

function sanitizeForLike(query: string): string {
  return query.replace(/[^a-zA-Z0-9 ]/g, " ").trim().slice(0, 60);
}

async function recallForDiscord(admin: SupabaseClient, query: string): Promise<AiKnowledgeResult[]> {
  try {
    return await recallKnowledge(query, 6, admin);
  } catch {
    const term = sanitizeForLike(query);
    if (!term) return [];
    const { data } = await admin
      .from("ai_knowledge")
      .select("id, category, title, content")
      .eq("is_active", true)
      .or(`title.ilike.%${term}%,content.ilike.%${term}%`)
      .limit(6);
    return (data ?? []).map((r) => ({
      id: String(r.id),
      category: String(r.category),
      title: String(r.title),
      content: String(r.content),
      score: 0,
    }));
  }
}

async function findOrCreateDiscordConversation(
  admin: SupabaseClient,
  userId: string,
  channelId: string | null,
): Promise<string> {
  if (channelId) {
    const { data } = await admin
      .from("ai_conversations")
      .select("id")
      .eq("source", "discord")
      .eq("channel_id", channelId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.id) return String(data.id);
  }
  return createConversation({ userId, source: "discord", channelId }, admin);
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > 16384) {
    return new Response("Request too large.", { status: 413 });
  }
  const body = await request.text();
  if (Buffer.byteLength(body) > 16384) return new Response("Request too large.", { status: 413 });
  if (!verifyDiscordSignature(body, request.headers.get("x-signature-timestamp"),
    request.headers.get("x-signature-ed25519"))) {
    return new Response("Invalid Discord signature.", { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON.", { status: 400 });
  }
  const interaction = parseDiscordInteraction(payload);
  if (!interaction) return new Response("Unsupported Discord interaction.", { status: 400 });
  const { env, ctx } = getCloudflareContext();
  if (!env.DISCORD_BOT_TOKEN) {
    console.error("GB-AI: DISCORD_BOT_TOKEN is not configured.");
    return new Response("GB-AI configuration is incomplete.", { status: 503 });
  }
  if (interaction.type === 1) {
    ctx.waitUntil(registerDiscordCommands(env.DISCORD_BOT_TOKEN).catch((error: unknown) => {
      console.error(redactSecrets(error instanceof Error ? error.message : "Discord command registration failed."));
    }));
    return Response.json({ type: 1 });
  }
  const action = discordCommandAction(interaction);
  if (action.reply) return Response.json(action.reply);
  if (!action.question || !env.AI || !env.DISCORD_AI_LIMIT) {
    console.error("GB-AI: AI or rate-limit binding is not configured.");
    return Response.json(discordReply("AI is not configured yet. Please contact the Founder."));
  }
  const ai = env.AI;
  const limiter = env.DISCORD_AI_LIMIT;
  const question = action.question;
  const token = interaction.token;
  const userId = interaction.member.user.id;
  const channelId =
    typeof (payload as { channel_id?: unknown }).channel_id === "string"
      ? String((payload as { channel_id: string }).channel_id)
      : null;
  ctx.waitUntil((async () => {
    let content: string;
    try {
      const { success } = await limiter.limit({ key: `gb-ai:${userId}` });
      if (!success) {
        content = "Please wait a minute before asking another question.";
      } else {
        const admin = getSupabaseAdmin();
        let referenceText = "";
        let history: AiContextMessage[] = [];
        let conversationId: string | null = null;
        let linkedId: string | null = null;
        if (admin) {
          try {
            linkedId = await resolveDiscordUserId(admin, userId);
            const recall = await recallForDiscord(admin, question);
            referenceText = formatAiReference(recall);
            if (linkedId) {
              conversationId = await findOrCreateDiscordConversation(admin, linkedId, channelId);
              history = await getConversationContext(conversationId, 20, admin);
              await saveMessage({ conversationId, role: "user", content: question }, admin);
            }
          } catch (error) {
            console.error(redactSecrets(error instanceof Error ? error.message : "GB-AI memory lookup failed."));
          }
        }
        const turns = history
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({ role: m.role, content: m.content }));

        const identity = await resolveIdentity({ admin, userClient: null, userId: linkedId, source: "discord" });
        const confirmMatch = /^confirm\s+([A-Za-z0-9_-]{1,64})$/i.exec(question.trim());
        const confirmedRequestId = confirmMatch ? confirmMatch[1] : null;
        const runId = (channelId ? `dc-${channelId}` : `dc-${userId}`).slice(0, 64);
        const audit = (actionName: string, detail: Record<string, unknown>) => {
          if (admin) logAiActivity(admin, { actorId: linkedId, source: "discord", action: actionName, detail }).catch(() => {});
        };
        const { registry, ctx: toolCtx } = buildContext({
          identity,
          admin,
          env: env as unknown as Record<string, unknown>,
          runId,
          confirmedRequestId,
          audit,
        });
        createRunController(runId);

        const system = `${buildAiSystemPrompt(referenceText)}\n\n${AI_AGENT_TOOL_INSTRUCTIONS}\n\n${formatToolCatalog(registry.list())}`;
        const { reply } = await runAgent({
          messages: [{ role: "system", content: system }, ...turns, { role: "user", content: question }],
          runModel: (msgs, maxTokens = 500) =>
            ai.run(DISCORD_AI_MODEL, { messages: msgs, max_tokens: maxTokens }).then((r) => r.response ?? ""),
          registry,
          ctx: toolCtx,
        });
        releaseRun(runId);
        if (!reply) throw new Error("Workers AI returned an empty answer.");
        content = reply;
        if (admin && conversationId && linkedId) {
          try {
            await saveMessage({ conversationId, role: "assistant", content }, admin);
            await logAiActivity(admin, {
              actorId: linkedId,
              source: "discord",
              action: "chat",
              detail: { conversationId, channelId },
            });
          } catch (error) {
            console.error(redactSecrets(error instanceof Error ? error.message : "GB-AI persistence failed."));
          }
        }
      }
    } catch {
      console.error("GB-AI answer generation failed; check Workers AI and rate-limit bindings.");
      content = "GB-AI could not generate an answer. Please try again later or contact the Founder.";
    }
    const response = await fetch(
      `https://discord.com/api/v10/webhooks/${DISCORD_APPLICATION_ID}/${encodeURIComponent(token)}/messages/@original`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(discordMessage(content)),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error(`Discord AI response delivery failed (${response.status}).`);
  })().catch((error: unknown) => {
    console.error(redactSecrets(error instanceof Error ? error.message : "Discord AI response delivery failed."));
  }));
  return Response.json({ type: 5, data: { flags: 64 } });
}