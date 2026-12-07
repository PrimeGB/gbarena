import { createPublicKey, verify } from "node:crypto";

export const DISCORD_APPLICATION_ID = process.env.DISCORD_APPLICATION_ID ?? "1576654331413930226";
export const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID ?? "1508229536058183791";
export const DISCORD_PUBLIC_KEY =
  process.env.DISCORD_PUBLIC_KEY ?? "cd39d406a28f5ae7ec5872aea6f7a3a8a4af731efc65fc3f7c5288d9b8d99a49";
export const DISCORD_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export const discordCommands = [
  {
    name: "gb",
    description: "GameBattles connection, help and account linking.",
    type: 1,
    options: [
      { name: "ping", description: "Check the GB-AI connection.", type: 1 },
      { name: "help", description: "Show available commands.", type: 1 },
      { name: "link", description: "Open GameBattles account linking.", type: 1 },
      { name: "start", description: "Get started on GameBattles.", type: 1 },
      { name: "ladders", description: "Find games and ladders.", type: 1 },
      { name: "teams", description: "Find or create a team.", type: 1 },
      { name: "matches", description: "Find or post a ladder match.", type: 1 },
      { name: "tournaments", description: "Find upcoming tournaments and cups.", type: 1 },
      { name: "support", description: "Get help or report a problem.", type: 1 },
    ],
  },
  {
    name: "gb-ai",
    description: "Ask GB-AI a question. Staff-only initial rollout.",
    type: 1,
    default_member_permissions: "32",
    options: [{
      name: "question",
      description: "A general question. Do not include secrets or private information.",
      type: 3,
      required: true,
      min_length: 1,
      max_length: 1000,
    }],
  },
];

type CommandOption = { name: string; type: number; value?: string };
export type DiscordInteraction = { type: 1; application_id: string } | {
  type: 2;
  application_id: string;
  guild_id: string;
  token: string;
  member: { permissions: string; user: { id: string } };
  data: { name: string; options: CommandOption[] };
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseDiscordInteraction(value: unknown): DiscordInteraction | null {
  if (!record(value) || typeof value.type !== "number" ||
      value.application_id !== DISCORD_APPLICATION_ID) return null;
  if (value.type === 1) return { type: 1, application_id: DISCORD_APPLICATION_ID };
  if (value.type !== 2 || value.guild_id !== DISCORD_GUILD_ID ||
      typeof value.token !== "string" || !/^[\w.-]{1,512}$/.test(value.token) ||
      !record(value.member) || !record(value.member.user) ||
      typeof value.member.user.id !== "string" || !/^\d{17,20}$/.test(value.member.user.id) ||
      typeof value.member.permissions !== "string" || !/^\d{1,20}$/.test(value.member.permissions) ||
      !record(value.data) || typeof value.data.name !== "string") return null;
  const options = value.data.options ?? [];
  if (!Array.isArray(options) || options.length > 25) return null;
  const parsed: CommandOption[] = [];
  for (const option of options) {
    if (!record(option) || typeof option.name !== "string" || typeof option.type !== "number" ||
        (option.value !== undefined && typeof option.value !== "string")) return null;
    parsed.push({ name: option.name, type: option.type,
      ...(typeof option.value === "string" ? { value: option.value } : {}) });
  }
  return {
    type: 2,
    application_id: DISCORD_APPLICATION_ID,
    guild_id: DISCORD_GUILD_ID,
    token: value.token,
    member: { permissions: value.member.permissions, user: { id: value.member.user.id } },
    data: { name: value.data.name, options: parsed },
  };
}

export function verifyDiscordSignature(body: string, timestamp: string | null, signature: string | null,
  now = Date.now(), publicKey = DISCORD_PUBLIC_KEY) {
  if (!timestamp || !/^\d{10}$/.test(timestamp) || !signature || !/^[a-f0-9]{128}$/i.test(signature) ||
      !/^[a-f0-9]{64}$/i.test(publicKey) || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(publicKey, "hex"),
    ]),
    format: "der",
    type: "spki",
  });
  return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signature, "hex"));
}

export function discordMessage(content: string) {
  return {
    content: content.slice(0, 2000),
    allowed_mentions: { parse: [] },
  };
}

export function discordReply(content: string) {
  return { type: 4, data: { ...discordMessage(content), flags: 64 } };
}

export function discordCommandAction(interaction: Extract<DiscordInteraction, { type: 2 }>) {
  if (interaction.data.name === "gb") {
    const option = interaction.data.options[0];
    if (interaction.data.options.length !== 1 || option?.type !== 1) {
      return { reply: discordReply("Use /gb help to see the available commands.") };
    }
    if (option.name === "ping") return { reply: discordReply("GB-AI is connected to Cloudflare.") };
    if (option.name === "link") {
      return { reply: discordReply("Sign in at https://gamebattles.app/profile/security and select Link Discord. Account linking requires the site's Discord OAuth provider to be configured.") };
    }
    if (option.name === "help") {
      return { reply: discordReply("/gb start - getting started\n/gb ladders - games and ladders\n/gb teams - find or create a team\n/gb matches - find or post a ladder match\n/gb tournaments - tournaments and cups\n/gb support - help and reports\n/gb link - Discord account linking\n/gb ping - connection check\n/gb-ai question - staff-only AI answers") };
    }
    const guidance: Record<string, string> = {
      start: "Welcome to GameBattles! Create an account, set up your profile and link your gaming IDs. Get started: https://gamebattles.app/getting-started",
      ladders: "Browse games and ladders, then check their rules and rankings: https://gamebattles.app/ladders",
      teams: "Find or create a team and manage your roster: https://gamebattles.app/team-hub",
      matches: "Find a ladder match or post one for another team to accept: https://gamebattles.app/matches/finder",
      tournaments: "See tournaments and their current registration details: https://gamebattles.app/tournaments",
      support: "For account help, technical problems or match disputes, contact the appropriate staff through support: https://gamebattles.app/support",
    };
    if (Object.prototype.hasOwnProperty.call(guidance, option.name)) {
      return { reply: discordReply(guidance[option.name]) };
    }
    return { reply: discordReply("That GB command is not supported.") };
  }
  if (interaction.data.name !== "gb-ai") return { reply: discordReply("That command is not supported.") };
  const permissions = BigInt(interaction.member.permissions);
  if ((permissions & BigInt(40)) === BigInt(0)) {
    return { reply: discordReply("AI answers are currently limited to staff with Manage Server permission.") };
  }
  const option = interaction.data.options[0];
  const question = option?.value?.trim();
  if (interaction.data.options.length !== 1 || option?.name !== "question" ||
      option.type !== 3 || !question || question.length > 1000) {
    return { reply: discordReply("Enter a question between 1 and 1,000 characters.") };
  }
  return { question };
}

function assertDiscordBotToken(botToken: string) {
  if (!/^[A-Za-z0-9._-]+$/.test(botToken)) {
    throw new Error("Discord bot token format is invalid.");
  }
}

export async function registerDiscordCommands(botToken: string, request = fetch) {
  assertDiscordBotToken(botToken);
  for (const command of discordCommands) {
    const response = await request(
      `https://discord.com/api/v10/applications/${DISCORD_APPLICATION_ID}/guilds/${DISCORD_GUILD_ID}/commands`,
      {
        method: "POST",
        headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error(`Discord command registration failed (${response.status}).`);
  }
}

export async function inspectDiscordConnection(botToken: string, request = fetch) {
  assertDiscordBotToken(botToken);
  const headers = { Authorization: `Bot ${botToken}` };
  async function get(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await request(`https://discord.com/api/v10${path}`, {
        headers, redirect: "error", signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error("Discord API is unreachable or timed out.");
    }
    if (!response.ok) throw new Error(`Discord connection check failed (${response.status}).`);
    return response.json();
  }

  const bot = await get("/users/@me");
  if (!record(bot) || bot.id !== DISCORD_APPLICATION_ID || bot.bot !== true) {
    throw new Error("The Discord bot does not match the configured application.");
  }
  const [guild, member, roles, channels, commands] = await Promise.all([
    get(`/guilds/${DISCORD_GUILD_ID}`),
    get(`/guilds/${DISCORD_GUILD_ID}/members/${DISCORD_APPLICATION_ID}`),
    get(`/guilds/${DISCORD_GUILD_ID}/roles`),
    get(`/guilds/${DISCORD_GUILD_ID}/channels`),
    get(`/applications/${DISCORD_APPLICATION_ID}/guilds/${DISCORD_GUILD_ID}/commands`),
  ]);
  if (!record(guild) || guild.id !== DISCORD_GUILD_ID ||
      !record(member) || !Array.isArray(member.roles) ||
      !member.roles.every((id: unknown) => typeof id === "string") ||
      !Array.isArray(roles) || !Array.isArray(channels) || !Array.isArray(commands)) {
    throw new Error("Discord returned invalid server information.");
  }
  const memberRoles = new Set<string>(member.roles);
  const foundRoles = new Set<string>();
  let basePermissions = BigInt(0);
  let hasEveryoneRole = false;
  for (const role of roles) {
    if (!record(role) || typeof role.id !== "string" ||
        typeof role.permissions !== "string" || !/^\d+$/.test(role.permissions)) {
      throw new Error("Discord returned invalid role permissions.");
    }
    if (role.id === DISCORD_GUILD_ID) hasEveryoneRole = true;
    if (memberRoles.has(role.id)) foundRoles.add(role.id);
    if (role.id === DISCORD_GUILD_ID || memberRoles.has(role.id)) {
      basePermissions |= BigInt(role.permissions);
    }
  }
  if (!hasEveryoneRole || foundRoles.size !== memberRoles.size) {
    throw new Error("Discord server permissions are incomplete.");
  }
  const administrator = guild.owner_id === DISCORD_APPLICATION_ID || (basePermissions & BigInt(8)) !== BigInt(0);
  const permissionFlags = { view: BigInt(1024), send: BigInt(2048), history: BigInt(65536),
    manageChannels: BigInt(16), manageRoles: BigInt(268435456) };
  const channelAccess = channels.map((channel: unknown) => {
    if (!record(channel) || typeof channel.id !== "string" || typeof channel.name !== "string" ||
        typeof channel.type !== "number" || !Array.isArray(channel.permission_overwrites)) {
      throw new Error("Discord returned invalid channel permissions.");
    }
    let permissions = basePermissions;
    let roleDeny = BigInt(0), roleAllow = BigInt(0);
    let everyoneDeny = BigInt(0), everyoneAllow = BigInt(0);
    let memberDeny = BigInt(0), memberAllow = BigInt(0);
    for (const overwrite of channel.permission_overwrites) {
      if (!record(overwrite) || typeof overwrite.id !== "string" ||
          (overwrite.type !== 0 && overwrite.type !== 1) ||
          typeof overwrite.allow !== "string" || !/^\d+$/.test(overwrite.allow) ||
          typeof overwrite.deny !== "string" || !/^\d+$/.test(overwrite.deny)) {
        throw new Error("Discord returned an invalid permission override.");
      }
      const allow = BigInt(overwrite.allow), deny = BigInt(overwrite.deny);
      if (overwrite.type === 0 && overwrite.id === DISCORD_GUILD_ID) {
        everyoneAllow = allow; everyoneDeny = deny;
      } else if (overwrite.type === 0 && memberRoles.has(overwrite.id)) {
        roleAllow |= allow; roleDeny |= deny;
      } else if (overwrite.type === 1 && overwrite.id === DISCORD_APPLICATION_ID) {
        memberAllow = allow; memberDeny = deny;
      }
    }
    if (!administrator) {
      permissions = (permissions & ~everyoneDeny) | everyoneAllow;
      permissions = (permissions & ~roleDeny) | roleAllow;
      permissions = (permissions & ~memberDeny) | memberAllow;
    }
    const can = (flag: bigint) => administrator || (permissions & flag) === flag;
    const view = can(permissionFlags.view);
    return { id: channel.id, name: channel.name, type: channel.type, view,
      send: view && can(permissionFlags.send), history: view && can(permissionFlags.history),
      manageChannels: can(permissionFlags.manageChannels) };
  });
  return {
    authenticated: true, guildId: DISCORD_GUILD_ID, administrator,
    manageRoles: administrator || (basePermissions & permissionFlags.manageRoles) !== BigInt(0),
    channels: channelAccess,
    commands: discordCommands.map(({ name, options }) => {
      const actual = commands.find((command: unknown) => record(command) && command.name === name);
      const actualOptions = record(actual) && Array.isArray(actual.options) ? actual.options : [];
      return {
        name, registered: Boolean(actual),
        missingOptions: options.filter((expected) => !actualOptions.some((option: unknown) =>
          record(option) && option.name === expected.name && option.type === expected.type)).map((option) => option.name),
      };
    }),
  };
}
