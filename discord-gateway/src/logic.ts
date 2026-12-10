/*
  Pure decision logic for the Discord Gateway worker. No I/O, no Cloudflare
  APIs — everything here is unit-tested in tests/discord-gateway-logic.test.mjs.
*/

export const INTENT_GUILDS = 1 << 0;
export const INTENT_GUILD_MESSAGES = 1 << 9;
export const INTENT_MESSAGE_CONTENT = 1 << 15;

/** Close code: bot token invalid. Retrying quickly cannot help. */
export const CLOSE_TOKEN_INVALID = 4004;
/** Close code: disallowed intents (privileged intent not enabled in the dev portal). */
export const CLOSE_DISALLOWED_INTENTS = 4014;

export function computeIntents(withMessageContent: boolean): number {
  return INTENT_GUILDS | INTENT_GUILD_MESSAGES | (withMessageContent ? INTENT_MESSAGE_CONTENT : 0);
}

export type GatewayMessageAuthor = { id?: unknown; bot?: unknown };
export type GatewayMessageMention = { id?: unknown };

export type GatewayMessageEvent = {
  author?: GatewayMessageAuthor | null;
  guild_id?: unknown;
  channel_id?: unknown;
  content?: unknown;
  mentions?: unknown;
};

export type MessageDecision =
  | { type: "ignore"; reason: string }
  | { type: "bare_mention"; userId: string; channelId: string; guildId: string | null }
  | { type: "answer"; userId: string; channelId: string; guildId: string | null; content: string };

function snowflake(value: unknown): string | null {
  return typeof value === "string" && /^\d{17,20}$/.test(value) ? value : null;
}

/** Remove every <@botId> / <@!botId> mention token and trim. */
export function cleanMention(content: string, botUserId: string | null): string {
  let cleaned = content;
  if (botUserId) {
    cleaned = cleaned.split(`<@${botUserId}>`).join(" ").split(`<@!${botUserId}>`).join(" ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

export function isMentioned(event: GatewayMessageEvent, botUserId: string | null): boolean {
  if (!botUserId) return false;
  const mentions = Array.isArray(event.mentions) ? event.mentions : [];
  if (mentions.some((m) => m && typeof m === "object" && (m as GatewayMessageMention).id === botUserId)) return true;
  const content = typeof event.content === "string" ? event.content : "";
  return content.includes(`<@${botUserId}>`) || content.includes(`<@!${botUserId}>`);
}

/*
  Decide what to do with one MESSAGE_CREATE dispatch.
  - Bots and our own messages are always ignored.
  - Guild messages are answered only when the bot is mentioned (MESSAGE_CONTENT
    intent delivers mention content even when the privileged intent is off).
  - DMs are answered whenever they carry text (DM content is always delivered).
  The GB brain still resolves identity per user; mentioning the bot grants no
  permissions by itself.
*/
export function decideMessage(
  event: GatewayMessageEvent,
  opts: { botUserId: string | null; guildId: string },
): MessageDecision {
  const authorId = snowflake(event.author?.id);
  if (!authorId) return { type: "ignore", reason: "no_author" };
  if (event.author?.bot === true) return { type: "ignore", reason: "bot_author" };
  if (opts.botUserId && authorId === opts.botUserId) return { type: "ignore", reason: "self" };
  const guildId = snowflake(event.guild_id);
  if (event.guild_id != null && guildId !== opts.guildId) return { type: "ignore", reason: "wrong_guild" };
  const channelId = snowflake(event.channel_id);
  if (!channelId) return { type: "ignore", reason: "no_channel" };
  const rawContent = typeof event.content === "string" ? event.content : "";
  const content = cleanMention(rawContent, opts.botUserId);
  if (guildId) {
    if (!isMentioned(event, opts.botUserId)) return { type: "ignore", reason: "not_mentioned" };
    if (!content) return { type: "bare_mention", userId: authorId, channelId, guildId };
    return { type: "answer", userId: authorId, channelId, guildId, content };
  }
  if (!content) return { type: "ignore", reason: "empty_dm" };
  return { type: "answer", userId: authorId, channelId, guildId: null, content };
}

/** Exponential reconnect backoff: 1s doubling to a 60s cap, plus up to 25% jitter. */
export function backoffMs(failures: number, rand: () => number = Math.random): number {
  const exponent = Math.min(Math.max(failures, 0), 10);
  const base = Math.min(60_000, 1_000 * 2 ** exponent);
  return Math.round(base + base * 0.25 * rand());
}
