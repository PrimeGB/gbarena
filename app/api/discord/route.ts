import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  DISCORD_APPLICATION_ID, discordCommandAction, discordMessage, discordReply,
  parseDiscordInteraction, registerDiscordCommands, verifyDiscordSignature,
} from "@/lib/discord";
import { runDiscordBrainTurn } from "@/lib/discordBrain";
import { redactSecrets } from "@/lib/aiTools/security";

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
      content = (await runDiscordBrainTurn({
        env: env as unknown as Record<string, unknown>,
        limiter,
        discordUserId: userId,
        channelId,
        question,
      })).content;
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
