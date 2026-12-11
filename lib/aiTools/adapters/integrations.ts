import type { ToolContext, ToolDefinition } from "../types";
import { envStr, fetchJson } from "./http";
import { DISCORD_GUILD_ID } from "../../discord";

export function discordConnection(ctx: ToolContext) {
  const token = envStr(ctx.env, "DISCORD_BOT_TOKEN");
  const guild = envStr(ctx.env, "DISCORD_GUILD_ID") ?? DISCORD_GUILD_ID;
  if (!token || !/^\d{17,20}$/.test(guild)) throw new Error("Discord integration not configured.");
  return { guild, headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" } };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isGuildChannel(value: unknown, guild: string, types: number[]): value is Record<string, unknown> {
  return isRecord(value) && value.guild_id === guild &&
    typeof value.id === "string" && /^\d{17,20}$/.test(value.id) &&
    typeof value.type === "number" && types.includes(value.type);
}

/*
  External-system adapters (Discord, Vercel, Cloudflare). Tokens are read from the
  server-side Worker env and never sent to the model. Each destination is a
  hardcoded host validated via an exact allowlist (assertFixedUrl); user input
  cannot influence the host. All are permission-gated by the registry.
*/
export function integrationTools(): ToolDefinition[] {
  return [
    {
      name: "discord_guild_info",
      description: "Get the configured Discord guild (server) metadata via the bot token.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: async (ctx) => {
        const { guild, headers } = discordConnection(ctx);
        return fetchJson(ctx, `https://discord.com/api/v10/guilds/${guild}`, {
          headers,
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_gateway_reconnect",
      description: "Safely reconnect the existing Discord Gateway and retry Message Content Intent after it has been enabled in the Discord Developer Portal.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: async (ctx) => {
        const secret = envStr(ctx.env, "GATEWAY_INTERNAL_SECRET");
        if (!secret) throw new Error("Discord Gateway reconnect is not configured.");
        return fetchJson(ctx, "https://gbarena-discord-gateway.kyle-mccutcheon58.workers.dev/kick", {
          method: "POST",
          headers: { "x-gb-gateway-secret": secret },
        }, { allowHosts: ["gbarena-discord-gateway.kyle-mccutcheon58.workers.dev"] });
      },
    },
    {
      name: "discord_list_members",
      description: "List a page of Discord guild members (bot token, staff only).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["limit"], types: { limit: "number" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const limit = Math.min(100, Math.max(1, Number(args.limit) || 25));
        return fetchJson(ctx, `https://discord.com/api/v10/guilds/${guild}/members?limit=${limit}`, {
          headers,
        }, { allowHosts: ["discord.com"] });
      },
    },
    ...(["channels", "roles"] as const).map((resource): ToolDefinition => ({
      name: `discord_list_${resource}`,
      description: `Read the configured GameBattles Discord server's ${resource}.`,
      risk: "read", approval: "none", permission: "staff_access", args: {},
      handler: async (ctx) => {
        const { guild, headers } = discordConnection(ctx);
        return fetchJson(ctx, `https://discord.com/api/v10/guilds/${guild}/${resource}`, { headers }, { allowHosts: ["discord.com"] });
      },
    })),
    {
      name: "discord_send_message",
      description: "Send a message in an existing GameBattles text or announcement channel as authorized staff. Never sends mentions.",
      risk: "write", approval: "none", permission: "staff_access",
      args: { required: ["channel_id", "content"], types: { channel_id: "string", content: "string" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        if (typeof args.channel_id !== "string" || !/^\d{17,20}$/.test(args.channel_id) ||
            typeof args.content !== "string" || !args.content.trim() || args.content.length > 2000) {
          throw new Error("A valid channel and a message of 1 to 2,000 characters are required.");
        }
        const url = `https://discord.com/api/v10/channels/${args.channel_id}`;
        const channel = await fetchJson(ctx, url, { headers }, { allowHosts: ["discord.com"] });
        if (!isGuildChannel(channel, guild, [0, 5])) {
          throw new Error("Messages are restricted to text channels in the configured GameBattles server.");
        }
        return fetchJson(ctx, `${url}/messages`, {
          method: "POST", headers,
          body: JSON.stringify({ content: args.content, allowed_mentions: { parse: [] } }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_create_channel",
      description: "Create a text channel in the GameBattles server with inherited server permissions as authorized staff.",
      risk: "write", approval: "none", permission: "staff_access",
      args: { required: ["name"], types: { name: "string" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        if (typeof args.name !== "string" || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(args.name)) {
          throw new Error("Use a channel name of 1 to 100 lowercase letters, numbers, underscores or hyphens.");
        }
        return fetchJson(ctx, `https://discord.com/api/v10/guilds/${guild}/channels`, {
          method: "POST", headers, body: JSON.stringify({ name: args.name, type: 0 }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_create_category",
      description: "Create a Discord category in the GameBattles server using its inherited server permissions.",
      risk: "write", approval: "none", permission: "staff_access",
      args: { required: ["name"], types: { name: "string" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const name = typeof args.name === "string" ? args.name.trim() : "";
        if (!name || name.length > 100 || /[@\r\n]/.test(name)) {
          throw new Error("Use a category name of 1 to 100 characters without mentions or line breaks.");
        }
        return fetchJson(ctx, `https://discord.com/api/v10/guilds/${guild}/channels`, {
          method: "POST", headers, body: JSON.stringify({ name, type: 4 }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_move_channel",
      description: "Move a text or announcement channel into a category in the configured GameBattles server. Existing permission overrides are preserved.",
      risk: "write", approval: "none", permission: "staff_access",
      args: { required: ["channel_id", "category_id"], types: { channel_id: "string", category_id: "string" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const channelId = String(args.channel_id);
        const categoryId = String(args.category_id);
        if (!/^\d{17,20}$/.test(channelId) || !/^\d{17,20}$/.test(categoryId)) {
          throw new Error("A valid channel ID and category ID are required.");
        }
        const channelUrl = `https://discord.com/api/v10/channels/${channelId}`;
        const categoryUrl = `https://discord.com/api/v10/channels/${categoryId}`;
        const [channel, category] = await Promise.all([
          fetchJson(ctx, channelUrl, { headers }, { allowHosts: ["discord.com"] }),
          fetchJson(ctx, categoryUrl, { headers }, { allowHosts: ["discord.com"] }),
        ]);
        if (!isGuildChannel(channel, guild, [0, 5])) {
          throw new Error("Only text or announcement channels in the configured GameBattles server can be moved.");
        }
        if (!isGuildChannel(category, guild, [4])) {
          throw new Error("The destination must be a category in the configured GameBattles server.");
        }
        return fetchJson(ctx, channelUrl, {
          method: "PATCH", headers, body: JSON.stringify({ parent_id: categoryId }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_publish_announcement",
      description: "Publish a titled embed in a GameBattles text or announcement channel as authorized staff. Never sends mentions.",
      risk: "write", approval: "none", permission: "staff_access",
      args: {
        required: ["channel_id", "title", "content"],
        types: { channel_id: "string", title: "string", content: "string" },
      },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const channelId = String(args.channel_id);
        const title = String(args.title).trim();
        const content = String(args.content).trim();
        if (!/^\d{17,20}$/.test(channelId) || !title || title.length > 256 || !content || content.length > 4096) {
          throw new Error("A valid channel ID, a title up to 256 characters and content up to 4,096 characters are required.");
        }
        const url = `https://discord.com/api/v10/channels/${channelId}`;
        const channel = await fetchJson(ctx, url, { headers }, { allowHosts: ["discord.com"] });
        if (!isGuildChannel(channel, guild, [0, 5])) {
          throw new Error("Announcements are restricted to text or announcement channels in the configured GameBattles server.");
        }
        return fetchJson(ctx, `${url}/messages`, {
          method: "POST", headers,
          body: JSON.stringify({
            embeds: [{ title, description: content }],
            allowed_mentions: { parse: [] },
          }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_create_forum_post",
      description: "Create a GameBattles forum post with a rich embed. Use tag IDs from the forum channel when required. Never sends mentions.",
      risk: "write", approval: "none", permission: "staff_access",
      args: {
        required: ["channel_id", "title", "content"],
        optional: ["tag_ids"],
        types: {
          channel_id: "string",
          title: "string",
          content: "string",
          tag_ids: "string[]",
        },
      },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const channelId = String(args.channel_id);
        const title = typeof args.title === "string" ? args.title.trim() : "";
        const content = typeof args.content === "string" ? args.content.trim() : "";
        if (!/^\d{17,20}$/.test(channelId) || !title || title.length > 100 ||
            !content || content.length > 4096) {
          throw new Error("A valid forum channel ID, a title up to 100 characters and content up to 4,096 characters are required.");
        }
        const url = `https://discord.com/api/v10/channels/${channelId}`;
        const channel = await fetchJson(ctx, url, { headers }, { allowHosts: ["discord.com"] });
        if (!isGuildChannel(channel, guild, [15])) {
          throw new Error("Forum posts are restricted to forum channels in the configured GameBattles server.");
        }
        const tagIds = args.tag_ids === undefined ? [] : args.tag_ids;
        if (!Array.isArray(tagIds) || !tagIds.every((id) => typeof id === "string" && /^\d{17,20}$/.test(id))) {
          throw new Error("tag_ids must contain valid Discord tag IDs.");
        }
        if (tagIds.length > 5 || new Set(tagIds).size !== tagIds.length) {
          throw new Error("Specify up to five unique forum tag IDs.");
        }
        const availableTags = Array.isArray(channel.available_tags)
          ? channel.available_tags.flatMap((tag: unknown) =>
              isRecord(tag) && typeof tag.id === "string" ? [tag.id] : [])
          : [];
        if (tagIds.some((id) => !availableTags.includes(id))) {
          throw new Error("Every tag ID must belong to this forum channel.");
        }
        const requiresTag = typeof channel.flags === "number" && (channel.flags & (1 << 4)) !== 0;
        if (requiresTag && tagIds.length === 0) {
          throw new Error("This forum requires a tag. Supply one of the channel's available tag IDs.");
        }
        return fetchJson(ctx, `${url}/threads`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            name: title,
            message: {
              embeds: [{ title, description: content }],
              allowed_mentions: { parse: [] },
            },
            ...(tagIds.length > 0 ? { applied_tags: tagIds } : {}),
          }),
        }, { allowHosts: ["discord.com"] });
      },
    },
    {
      name: "discord_read_channel_messages",
      description: "Read recent messages in a text, announcement or thread channel the bot can access in the configured GameBattles server.",
      risk: "read", approval: "none", permission: "staff_access",
      args: {
        required: ["channel_id"],
        optional: ["limit"],
        types: { channel_id: "string", limit: "number" },
      },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        const channelId = String(args.channel_id);
        if (!/^\d{17,20}$/.test(channelId)) throw new Error("A valid channel ID is required.");
        const url = `https://discord.com/api/v10/channels/${channelId}`;
        const channel = await fetchJson(ctx, url, { headers }, { allowHosts: ["discord.com"] });
        if (!isGuildChannel(channel, guild, [0, 5, 10, 11, 12])) {
          throw new Error("Message history is restricted to accessible channels in the configured GameBattles server.");
        }
        const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || 25)));
        const raw = await fetchJson(ctx, `${url}/messages?limit=${limit}`, { headers }, { allowHosts: ["discord.com"] });
        if (!Array.isArray(raw)) throw new Error("Discord returned an invalid message history.");
        return raw.slice(0, limit).flatMap((value) => {
          if (!isRecord(value)) return [];
          const author = isRecord(value.author) ? value.author : {};
          return [{
            id: typeof value.id === "string" ? value.id : null,
            author: typeof author.username === "string" ? author.username : "Unknown member",
            content: typeof value.content === "string" ? value.content : "",
            timestamp: typeof value.timestamp === "string" ? value.timestamp : null,
          }];
        });
      },
    },
    {
      name: "vercel_list_deployments",
      description: "List recent Vercel deployments for the configured project.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["limit"], types: { limit: "number" } },
      handler: async (ctx, args) => {
        const token = envStr(ctx.env, "VERCEL_TOKEN");
        const project = envStr(ctx.env, "VERCEL_PROJECT_ID");
        if (!token || !project) throw new Error("Vercel integration not configured.");
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 10));
        return fetchJson(ctx, `https://api.vercel.com/v6/deployments?projectId=${project}&limit=${limit}`, {
          headers: { Authorization: `Bearer ${token}` },
        }, { allowHosts: ["api.vercel.com"] });
      },
    },
    {
      name: "vercel_get_deployment",
      description: "Inspect one Vercel deployment by id.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["deployment_id"], types: { deployment_id: "string" } },
      handler: async (ctx, args) => {
        const token = envStr(ctx.env, "VERCEL_TOKEN");
        if (!token) throw new Error("Vercel integration not configured.");
        const id = encodeURIComponent(String(args.deployment_id));
        return fetchJson(ctx, `https://api.vercel.com/v13/deployments/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        }, { allowHosts: ["api.vercel.com"] });
      },
    },
    {
      name: "vercel_deploy",
      description: "Trigger a production deployment from main. Founder + explicit second confirmation required.",
      risk: "deploy",
      approval: "founder_confirm",
      permission: "founder",
      args: {},
      handler: async (ctx) => {
        const token = envStr(ctx.env, "VERCEL_TOKEN");
        if (!token) throw new Error("Vercel integration not configured.");
        return fetchJson(ctx, "https://api.vercel.com/v13/deployments?forceNew=1", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ gitSource: { type: "github", repoId: 1251762646, ref: "main" } }),
        }, { allowHosts: ["api.vercel.com"] });
      },
    },
    {
      name: "cloudflare_list_workers",
      description: "List Cloudflare Workers in the configured account.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: async (ctx) => {
        const token = envStr(ctx.env, "CLOUDFLARE_API_TOKEN");
        const account = envStr(ctx.env, "CLOUDFLARE_ACCOUNT_ID");
        if (!token || !account) throw new Error("Cloudflare integration not configured.");
        return fetchJson(ctx, `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts`, {
          headers: { Authorization: `Bearer ${token}` },
        }, { allowHosts: ["api.cloudflare.com"] });
      },
    },
  ];
}