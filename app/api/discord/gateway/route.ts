import { getCloudflareContext } from "@opennextjs/cloudflare";
import { DISCORD_GUILD_ID } from "@/lib/discord";
import { runDiscordBrainTurn, type DiscordBrainLimiter } from "@/lib/discordBrain";
import { redactSecrets } from "@/lib/aiTools/security";

/*
  Internal endpoint for the Discord Gateway worker (discord-gateway/).
  The gateway Durable Object holds the persistent Discord socket and forwards
  authorized mentions here; this route runs the exact same brain turn as the
  /gb-ai slash command. Access requires the shared GATEWAY_INTERNAL_SECRET.
  Fails closed (503) when the secret or rate-limit binding is not configured.
  Message content is never logged.
*/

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
  for (let i = 0; i < expected.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

export async function GET() {
  const env = runtimeEnv();
  const secret = env.GATEWAY_INTERNAL_SECRET;
  const limiter = env.DISCORD_AI_LIMIT as DiscordBrainLimiter | undefined;
  return Response.json({
    configured: typeof secret === "string" && secret.length >= 32 && Boolean(limiter?.limit),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const env = runtimeEnv();
  const secret = env.GATEWAY_INTERNAL_SECRET;
  if (typeof secret !== "string" || secret.length < 32) {
    return Response.json({ error: "gateway_not_configured" }, { status: 503 });
  }
  if (!secretMatches(request.headers.get("x-gb-gateway-secret"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const limiter = env.DISCORD_AI_LIMIT as DiscordBrainLimiter | undefined;
  if (!limiter?.limit) {
    return Response.json({ error: "gateway_not_configured" }, { status: 503 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 16384) {
    return Response.json({ error: "request_too_large" }, { status: 413 });
  }
  const body = await request.text();
  if (Buffer.byteLength(body) > 16384) {
    return Response.json({ error: "request_too_large" }, { status: 413 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
  const discordUserId = record?.discord_user_id;
  const channelId = record?.channel_id;
  const guildId = record?.guild_id;
  const content = typeof record?.content === "string" ? record.content.trim() : "";
  if (!isSnowflake(discordUserId) || !isSnowflake(channelId) || !content || content.length > 2000) {
    return Response.json({ error: "invalid_event" }, { status: 400 });
  }
  if (guildId !== null && guildId !== undefined && guildId !== DISCORD_GUILD_ID) {
    return Response.json({ error: "wrong_guild" }, { status: 403 });
  }
  try {
    const result = await runDiscordBrainTurn({
      env,
      limiter,
      discordUserId,
      channelId,
      question: content,
    });
    return Response.json({ reply: result.content.slice(0, 2000) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(redactSecrets(error instanceof Error ? error.message : "Gateway brain turn failed."));
    return Response.json({ error: "brain_turn_failed" }, { status: 502 });
  }
}
