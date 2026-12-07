import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  DISCORD_APPLICATION_ID, discordCommandAction, discordMessage,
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
import { createModelClient } from "@/lib/ai/model";
import { getProjectContext } from "@/lib/ai/projectContext";
import { runAgentLoop, buildContext, resolveIdentity, createRunController, releaseRun } from "@/lib/aiTools";
import { redactSecrets } from "@/lib/aiTools/security";
import { runtimeModel, workspaceHistory } from "@/lib/ai/workspace";

declare global {
  interface CloudflareEnv {
    DISCORD_BOT_TOKEN?: string;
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

/*
  Discord uses a server-side service-role client (never exposed). The service role
  cannot pass the auth.uid()-based staff gate inside gb_ai_recall, so recall falls
  back to active knowledge only. Identity is resolved from the linked GameBattles
  account; the same central registry, permissions and approvals as web are used.
*/
function getSupabaseAdmin(env: Record<string, unknown>): SupabaseClient | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (typeof url !== "string" || typeof key !== "string" || !url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function resolveDiscordUserId(admin: SupabaseClient, discordUserId: string): Promise<string | null> {
  const { data, error } = await admin.rpc("gb_discord_linked_user", {
    p_discord_id: discordUserId,
  });
  if (error) throw new Error("Discord account linking could not be checked.");
  if (data !== null && typeof data !== "string") {
    throw new Error("Discord account linking returned an invalid user.");
  }
  return data;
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
    const { data, error } = await admin
      .from("ai_knowledge")
      .select("id, category, title, content")
      .eq("is_active", true)
      .or(`title.ilike.%${term}%,content.ilike.%${term}%`)
      .limit(6);
    if (error) throw new Error("Shared knowledge could not be recalled.");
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
    const { data, error } = await admin
      .from("ai_conversations")
      .select("id")
      .eq("source", "discord")
      .eq("channel_id", channelId)
      .eq("user_id", userId)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Discord conversation history could not be loaded.");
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
  if (!action.question || !env.DISCORD_AI_LIMIT) {
    console.error("GB-AI: rate-limit binding is not configured.");
    return Response.json(discordReply("AI is not configured yet. Please contact the Founder."));
  }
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
        const mergedEnv = { ...process.env, ...(env as unknown as Record<string, unknown>) };
        const admin = getSupabaseAdmin(mergedEnv);
        const runtime = admin ? await runtimeModel(admin, mergedEnv) : null;
        if (runtime?.blocked) throw new Error(runtime.blocked);
        const envRecord = runtime?.env ?? mergedEnv;
        if (!admin) console.warn("GB-AI Discord: shared storage is not configured; conversation persistence is unavailable.");
        const linkedId = admin ? await resolveDiscordUserId(admin, userId) : null;
        const identity = await resolveIdentity({ admin, userClient: null, userId: linkedId, source: "discord" });
        let referenceText = "";
        let history: Pick<AiContextMessage, "role" | "content">[] = [];
        let conversationId: string | null = null;
        let lastMessageId = 0;
        if (admin && identity.isStaff && linkedId) {
          try {
            const recall = await recallForDiscord(admin, question);
            referenceText = formatAiReference(recall);
            if (identity.isFounder) {
              const workspace = await workspaceHistory(admin, linkedId);
              conversationId = workspace.conversationId;
              lastMessageId = workspace.lastMessageId;
              history = workspace.messages;
            } else {
              conversationId = await findOrCreateDiscordConversation(admin, linkedId, channelId);
              history = await getConversationContext(conversationId, 20, admin);
              await saveMessage({ conversationId, role: "user", content: question }, admin);
            }
          } catch (error) {
            console.error(redactSecrets(error instanceof Error ? error.message : "GB-AI memory lookup failed."));
            if (identity.isFounder) throw new Error("Shared Founder history could not be loaded.");
          }
        }
        const turns = history
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

        const confirmMatch = /^confirm\s+([A-Za-z0-9_-]{1,64})$/i.exec(question.trim());
        const confirmedRequestId = confirmMatch ? confirmMatch[1] : null;
        const runId = `dc-${userId}-${channelId ?? "direct"}`;
        const audit = (actionName: string, detail: Record<string, unknown>) => {
          if (admin) logAiActivity(admin, { actorId: linkedId, source: "discord", action: actionName, detail }).catch(() => {});
        };
        const { registry, ctx: toolCtx } = buildContext({
          identity,
          admin,
          env: envRecord,
          runId,
          confirmedRequestId,
          audit,
        });

        const model = createModelClient(envRecord);
        if (!model.config.configured) {
          throw new Error(`AI model is not configured. ${model.config.missing.join(" ")}`);
        }
        const projectContext = await getProjectContext(envRecord, identity.isStaff ? admin : null);
        const system = `${buildAiSystemPrompt(referenceText, projectContext)}\n\n${AI_AGENT_TOOL_INSTRUCTIONS}\n\n${formatToolCatalog(registry.list())}`;
        const controller = createRunController(runId);
        toolCtx.signal = controller.signal;
        const { reply, trace } = await runAgentLoop({
          model,
          messages: [{ role: "system", content: system }, ...turns, { role: "user", content: question }],
          registry,
          ctx: toolCtx,
        }).finally(() => releaseRun(runId, controller));
        if (!reply) throw new Error("The model returned an empty answer.");
        const used = trace.filter((t) => t.ok).map((t) => t.name);
        content = used.length > 0 ? `${reply}\n\n— Tools used: ${used.join(", ")}` : reply;
        if (admin && linkedId && identity.isFounder) {
          const saved = await admin.rpc("gb_ai_workspace_append_for_actor", {
            p_actor: linkedId, p_conversation: conversationId, p_expected: lastMessageId,
            p_question: question, p_answer: content.slice(0, 8000),
          });
          if (saved.error || !saved.data) throw new Error("Shared conversation changed or could not be saved. Retry with current history.");
          conversationId = saved.data.conversationId;
        }
        if (admin && conversationId && linkedId) {
          try {
            if (!identity.isFounder) await saveMessage({ conversationId, role: "assistant", content }, admin);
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
      console.error("GB-AI answer generation failed; check the model provider configuration and rate-limit binding.");
      content = "GB-AI could not generate an answer. Please try again later.";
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