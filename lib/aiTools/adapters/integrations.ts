import type { ToolContext, ToolDefinition } from "../types";
import { envStr, fetchJson } from "./http";
import { DISCORD_GUILD_ID } from "../../discord";

function discordConnection(ctx: ToolContext) {
  const token = envStr(ctx.env, "DISCORD_BOT_TOKEN");
  const guild = envStr(ctx.env, "DISCORD_GUILD_ID") ?? DISCORD_GUILD_ID;
  if (!token || !/^\d{17,20}$/.test(guild)) throw new Error("Discord integration not configured.");
  return { guild, headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" } };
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
      description: "Send a message in an existing GameBattles text channel after Founder confirmation. Never sends mentions.",
      risk: "write", approval: "founder_confirm", permission: "founder",
      args: { required: ["channel_id", "content"], types: { channel_id: "string", content: "string" } },
      handler: async (ctx, args) => {
        const { guild, headers } = discordConnection(ctx);
        if (typeof args.channel_id !== "string" || !/^\d{17,20}$/.test(args.channel_id) ||
            typeof args.content !== "string" || !args.content.trim() || args.content.length > 2000) {
          throw new Error("A valid channel and a message of 1 to 2,000 characters are required.");
        }
        const url = `https://discord.com/api/v10/channels/${args.channel_id}`;
        const channel = await fetchJson(ctx, url, { headers }, { allowHosts: ["discord.com"] });
        if (!channel || typeof channel !== "object" || !("guild_id" in channel) || channel.guild_id !== guild ||
            !("type" in channel) || ![0, 5].includes(Number(channel.type))) {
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
      description: "Create a text channel in the GameBattles server with inherited server permissions after Founder confirmation.",
      risk: "write", approval: "founder_confirm", permission: "founder",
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