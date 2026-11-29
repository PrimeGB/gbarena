import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  DISCORD_AI_MODEL, DISCORD_APPLICATION_ID, discordCommandAction, discordMessage,
  discordReply, parseDiscordInteraction, registerDiscordCommands, verifyDiscordSignature,
} from "@/lib/discord";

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
    // Discord verifies the endpoint with a signed PING; synchronize only this bot's named commands.
    ctx.waitUntil(registerDiscordCommands(env.DISCORD_BOT_TOKEN).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "Discord command registration failed.");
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
  ctx.waitUntil((async () => {
    let content: string;
    try {
      const { success } = await limiter.limit({ key: `gb-ai:${userId}` });
      if (!success) {
        content = "Please wait a minute before asking another question.";
      } else {
        const answer = await ai.run(DISCORD_AI_MODEL, {
          messages: [
            {
              role: "system",
              content: "You are GB-AI, the GameBattles community assistant. Answer general gaming and community questions concisely. All GameBattles matches are ladder matches. You have no access to private site data and no action tools. Never claim to perform moderation, role changes, match or reward changes, deployments, purchases, spending or deletion. These actions are disabled pending an authenticated human approval system. Do not request credentials or private information. Do not invent live site status or rules. Keep answers under 1,800 characters.",
            },
            { role: "user", content: question },
          ],
          max_tokens: 400,
        });
        if (!answer.response?.trim()) throw new Error("Workers AI returned an empty answer.");
        content = answer.response;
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
    console.error(error instanceof Error ? error.message : "Discord AI response delivery failed.");
  }));
  return Response.json({ type: 5, data: { flags: 64 } });
}
