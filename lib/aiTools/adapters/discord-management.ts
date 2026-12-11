import { fetchJson } from "./http";
import {
  discordConnection,
  isGuildChannel,
  isRecord,
} from "./integrations";
import type { ToolContext, ToolDefinition } from "../types";

const DISCORD_API = "https://discord.com/api/v10";
const DISCORD_HOSTS = ["discord.com"];
const DISCORD_SNOWFLAKE = /^\d{17,20}$/;

const DISCORD_PERMISSION_BITS: Record<string, bigint> = {
  view_channel: BigInt(1) << BigInt(10),
  send_messages: BigInt(1) << BigInt(11),
  embed_links: BigInt(1) << BigInt(14),
  attach_files: BigInt(1) << BigInt(15),
  read_message_history: BigInt(1) << BigInt(16),
  manage_channels: BigInt(1) << BigInt(4),
  manage_roles: BigInt(1) << BigInt(28),
  pin_messages: BigInt(1) << BigInt(51),
};

type DiscordConnection = ReturnType<typeof discordConnection>;

async function discordApi(
  ctx: ToolContext,
  connection: DiscordConnection,
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
): Promise<unknown> {
  return fetchJson(
    ctx,
    `${DISCORD_API}${path}`,
    {
      method,
      headers: connection.headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { allowHosts: DISCORD_HOSTS },
  );
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${key} is required.`);
  }
  return value.trim();
}

function validateId(value: string, label: string): string {
  if (!DISCORD_SNOWFLAKE.test(value)) {
    throw new Error(`${label} must be a valid Discord ID.`);
  }
  return value;
}

function validateName(value: string, label: string): string {
  if (!value || value.length > 100 || /[\r\n]/.test(value)) {
    throw new Error(`${label} must be between 1 and 100 characters.`);
  }
  return value;
}

function validateStringList(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    throw new Error(`${label} must be an array of permission names.`);
  }
  return value;
}

async function getGuildChannel(
  ctx: ToolContext,
  connection: DiscordConnection,
  channelId: string,
  allowedTypes: number[],
): Promise<Record<string, unknown>> {
  validateId(channelId, "channel_id");
  const channel = await discordApi(ctx, connection, `/channels/${channelId}`);
  if (!isGuildChannel(channel, connection.guild, allowedTypes)) {
    throw new Error("The channel does not belong to the configured Discord server or has an unsupported type.");
  }
  return channel;
}

async function getGuildRoles(
  ctx: ToolContext,
  connection: DiscordConnection,
): Promise<Record<string, unknown>[]> {
  const result = await discordApi(
    ctx,
    connection,
    `/guilds/${connection.guild}/roles`,
  );
  if (!Array.isArray(result) || !result.every(isRecord)) {
    throw new Error("Discord returned an invalid guild roles response.");
  }
  return result;
}

async function verifyTarget(
  ctx: ToolContext,
  connection: DiscordConnection,
  targetId: string,
  targetType: string,
): Promise<number> {
  validateId(targetId, "target_id");
  if (targetType === "role") {
    const roles = await getGuildRoles(ctx, connection);
    if (!roles.some((role) => role.id === targetId)) {
      throw new Error("The target role does not belong to the configured Discord server.");
    }
    return 0;
  }
  if (targetType === "member") {
    const member = await discordApi(
      ctx,
      connection,
      `/guilds/${connection.guild}/members/${targetId}`,
    );
    if (
      !isRecord(member) ||
      !isRecord(member.user) ||
      member.user.id !== targetId
    ) {
      throw new Error("The target member does not belong to the configured Discord server.");
    }
    return 1;
  }
  throw new Error("target_type must be role or member.");
}

function permissionMask(names: string[], label: string): bigint {
  let mask = BigInt(0);
  for (const name of names) {
    const bit = DISCORD_PERMISSION_BITS[name];
    if (
      !Object.prototype.hasOwnProperty.call(DISCORD_PERMISSION_BITS, name) ||
      typeof bit !== "bigint"
    ) {
      throw new Error(`${label} contains an unsupported permission: ${name}.`);
    }
    mask |= bit;
  }
  return mask;
}

async function verifyRole(
  ctx: ToolContext,
  connection: DiscordConnection,
  roleId: string,
): Promise<Record<string, unknown>> {
  validateId(roleId, "role_id");
  const roles = await getGuildRoles(ctx, connection);
  const role = roles.find((item) => item.id === roleId);
  if (!role) {
    throw new Error("The role does not belong to the configured Discord server.");
  }
  if (role.id === connection.guild || role.managed === true) {
    throw new Error("The default or integration-managed role cannot be changed by this tool.");
  }
  return role;
}

async function verifyMember(
  ctx: ToolContext,
  connection: DiscordConnection,
  memberId: string,
): Promise<void> {
  validateId(memberId, "member_id");
  const member = await discordApi(
    ctx,
    connection,
    `/guilds/${connection.guild}/members/${memberId}`,
  );
  if (!isRecord(member) || !isRecord(member.user) || member.user.id !== memberId) {
    throw new Error("The member does not belong to the configured Discord server.");
  }
}

function memberRoleTool(
  action: "add" | "remove",
): ToolDefinition {
  const method = action === "add" ? "PUT" : "DELETE";
  return {
    name: action === "add" ? "discord_add_member_role" : "discord_remove_member_role",
    description:
      action === "add"
        ? "Add an existing role to a member. Founder confirmation is required."
        : "Remove an existing role from a member. Founder confirmation is required.",
    risk: "destructive",
    approval: "founder_confirm",
    permission: "founder",
    args: {
      required: ["member_id", "role_id"],
      types: { member_id: "string", role_id: "string" },
    },
    handler: async (ctx, args) => {
      const connection = discordConnection(ctx);
      const memberId = validateId(requiredString(args, "member_id"), "member_id");
      const roleId = validateId(requiredString(args, "role_id"), "role_id");
      await verifyMember(ctx, connection, memberId);
      await verifyRole(ctx, connection, roleId);
      await discordApi(
        ctx,
        connection,
        `/guilds/${connection.guild}/members/${memberId}/roles/${roleId}`,
        method,
      );
      return {
        status: "ok",
        action,
        member_id: memberId,
        role_id: roleId,
      };
    },
  };
}

export function discordManagementTools(): ToolDefinition[] {
  return [
    {
      name: "discord_rename_channel",
      description: "Rename a Discord channel or category in the configured server.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["channel_id", "name"],
        types: { channel_id: "string", name: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const channelId = validateId(requiredString(args, "channel_id"), "channel_id");
        const name = validateName(requiredString(args, "name"), "name");
        await getGuildChannel(ctx, connection, channelId, [0, 2, 4, 5, 13, 15]);
        const result = await discordApi(
          ctx,
          connection,
          `/channels/${channelId}`,
          "PATCH",
          { name },
        );
        return result;
      },
    },
    {
      name: "discord_delete_channel",
      description: "Delete a Discord channel or category. Founder confirmation is required.",
      risk: "destructive",
      approval: "founder_confirm",
      permission: "founder",
      args: {
        required: ["channel_id"],
        types: { channel_id: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const channelId = validateId(requiredString(args, "channel_id"), "channel_id");
        await getGuildChannel(ctx, connection, channelId, [0, 2, 4, 5, 13, 15]);
        await discordApi(ctx, connection, `/channels/${channelId}`, "DELETE");
        return { status: "ok", deleted_channel_id: channelId };
      },
    },
    {
      name: "discord_set_channel_overwrite",
      description:
        "Apply or reset selected channel permissions for a role or member. Permission changes require Founder confirmation; Administrator and Manage Server are unsupported. The operation preserves unrelated permission bits.",
      risk: "destructive",
      approval: "founder_confirm",
      permission: "founder",
      args: {
        required: ["channel_id", "target_id", "target_type"],
        optional: ["allow", "deny", "reset"],
        types: {
          channel_id: "string",
          target_id: "string",
          target_type: "string",
          allow: "string[]",
          deny: "string[]",
          reset: "string[]",
        },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const channelId = validateId(requiredString(args, "channel_id"), "channel_id");
        const targetId = validateId(requiredString(args, "target_id"), "target_id");
        const targetType = requiredString(args, "target_type");
        const overwriteType = await verifyTarget(
          ctx,
          connection,
          targetId,
          targetType,
        );
        const channel = await getGuildChannel(
          ctx,
          connection,
          channelId,
          [0, 4, 5, 15],
        );
        const allowNames = validateStringList(args.allow, "allow");
        const denyNames = validateStringList(args.deny, "deny");
        const resetNames = validateStringList(args.reset, "reset");
        const allowMask = permissionMask(allowNames, "allow");
        const denyMask = permissionMask(denyNames, "deny");
        const resetMask = permissionMask(resetNames, "reset");
        if (
          (allowMask & denyMask) !== BigInt(0) ||
          ((allowMask | denyMask) & resetMask) !== BigInt(0)
        ) {
          throw new Error("A permission cannot be allowed, denied, and reset in the same request.");
        }
        if ((allowMask | denyMask | resetMask) === BigInt(0)) {
          throw new Error("Specify at least one permission to allow, deny, or reset.");
        }
        if (!Array.isArray(channel.permission_overwrites)) {
          throw new Error("Discord returned no permission overwrite data for this channel.");
        }
        const overwrite = channel.permission_overwrites.find(
          (entry: unknown) =>
            isRecord(entry) &&
            entry.id === targetId &&
            entry.type === overwriteType,
        );
        let currentAllow = BigInt(0);
        let currentDeny = BigInt(0);
        if (overwrite !== undefined) {
          if (!isRecord(overwrite)) {
            throw new Error("Discord returned invalid permission overwrite data.");
          }
          currentAllow = BigInt(String(overwrite.allow ?? "0"));
          currentDeny = BigInt(String(overwrite.deny ?? "0"));
        }
        currentAllow = (currentAllow & ~resetMask) | allowMask;
        currentDeny = (currentDeny & ~resetMask) | denyMask;
        currentAllow &= ~denyMask;
        currentDeny &= ~allowMask;
        if (currentAllow === BigInt(0) && currentDeny === BigInt(0)) {
          await discordApi(
            ctx,
            connection,
            `/channels/${channelId}/permissions/${targetId}`,
            "DELETE",
          );
          return {
            status: "ok",
            channel_id: channelId,
            target_id: targetId,
            reset: resetNames,
          };
        }
        await discordApi(
          ctx,
          connection,
          `/channels/${channelId}/permissions/${targetId}`,
          "PUT",
          {
            type: overwriteType,
            allow: currentAllow.toString(),
            deny: currentDeny.toString(),
          },
        );
        return {
          status: "ok",
          channel_id: channelId,
          target_id: targetId,
          allow: allowNames,
          deny: denyNames,
          reset: resetNames,
        };
      },
    },
    {
      name: "discord_create_role",
      description: "Create a role with no permissions. Additional privilege assignment requires Founder confirmation.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["name"],
        types: { name: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const name = validateName(requiredString(args, "name"), "name");
        return discordApi(
          ctx,
          connection,
          `/guilds/${connection.guild}/roles`,
          "POST",
          { name, permissions: "0", color: 0, hoist: false, mentionable: false },
        );
      },
    },
    {
      name: "discord_edit_role",
      description: "Edit a role's name or display settings without changing its permissions.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["role_id"],
        optional: ["name", "color", "hoist", "mentionable"],
        types: {
          role_id: "string",
          name: "string",
          color: "number",
          hoist: "boolean",
          mentionable: "boolean",
        },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const roleId = validateId(requiredString(args, "role_id"), "role_id");
        await verifyRole(ctx, connection, roleId);
        const changes: Record<string, unknown> = {};
        if (args.name !== undefined) {
          changes.name = validateName(requiredString(args, "name"), "name");
        }
        if (args.color !== undefined) {
          if (
            typeof args.color !== "number" ||
            !Number.isInteger(args.color) ||
            args.color < 0 ||
            args.color > 0xffffff
          ) {
            throw new Error("color must be an integer from 0 to 16777215.");
          }
          changes.color = args.color;
        }
        if (args.hoist !== undefined) {
          if (typeof args.hoist !== "boolean") {
            throw new Error("hoist must be a boolean.");
          }
          changes.hoist = args.hoist;
        }
        if (args.mentionable !== undefined) {
          if (typeof args.mentionable !== "boolean") {
            throw new Error("mentionable must be a boolean.");
          }
          changes.mentionable = args.mentionable;
        }
        if (Object.keys(changes).length === 0) {
          throw new Error("Specify at least one role display field to update.");
        }
        return discordApi(
          ctx,
          connection,
          `/guilds/${connection.guild}/roles/${roleId}`,
          "PATCH",
          changes,
        );
      },
    },
    {
      name: "discord_set_role_permissions",
      description:
        "Grant or remove selected channel and role permissions from a role. Permission changes require Founder confirmation; Administrator and Manage Server are unsupported.",
      risk: "destructive",
      approval: "founder_confirm",
      permission: "founder",
      args: {
        required: ["role_id"],
        optional: ["allow", "remove"],
        types: {
          role_id: "string",
          allow: "string[]",
          remove: "string[]",
        },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const roleId = validateId(requiredString(args, "role_id"), "role_id");
        const role = await verifyRole(ctx, connection, roleId);
        const allowNames = validateStringList(args.allow, "allow");
        const removeNames = validateStringList(args.remove, "remove");
        const allowMask = permissionMask(allowNames, "allow");
        const removeMask = permissionMask(removeNames, "remove");
        if ((allowMask & removeMask) !== BigInt(0)) {
          throw new Error("A permission cannot be granted and removed in the same request.");
        }
        if ((allowMask | removeMask) === BigInt(0)) {
          throw new Error("Specify at least one permission to grant or remove.");
        }
        const currentPermissions = BigInt(String(role.permissions ?? "0"));
        const permissions =
          (currentPermissions | allowMask) & ~removeMask;
        return discordApi(
          ctx,
          connection,
          `/guilds/${connection.guild}/roles/${roleId}`,
          "PATCH",
          { permissions: permissions.toString() },
        );
      },
    },
    {
      name: "discord_delete_role",
      description: "Delete an existing role. Founder confirmation is required.",
      risk: "destructive",
      approval: "founder_confirm",
      permission: "founder",
      args: {
        required: ["role_id"],
        types: { role_id: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const roleId = validateId(requiredString(args, "role_id"), "role_id");
        await verifyRole(ctx, connection, roleId);
        await discordApi(
          ctx,
          connection,
          `/guilds/${connection.guild}/roles/${roleId}`,
          "DELETE",
        );
        return { status: "ok", deleted_role_id: roleId };
      },
    },
    memberRoleTool("add"),
    memberRoleTool("remove"),
    {
      name: "discord_pin_message",
      description: "Pin a message in a Discord channel.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["channel_id", "message_id"],
        types: { channel_id: "string", message_id: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const channelId = validateId(requiredString(args, "channel_id"), "channel_id");
        const messageId = validateId(requiredString(args, "message_id"), "message_id");
        await getGuildChannel(ctx, connection, channelId, [0, 5, 15]);
        const message = await discordApi(
          ctx,
          connection,
          `/channels/${channelId}/messages/${messageId}`,
        );
        if (!isRecord(message) || message.channel_id !== channelId) {
          throw new Error("The message does not belong to the specified channel.");
        }
        await discordApi(
          ctx,
          connection,
          `/channels/${channelId}/pins/${messageId}`,
          "PUT",
        );
        return { status: "ok", channel_id: channelId, message_id: messageId };
      },
    },
    {
      name: "discord_unpin_message",
      description: "Unpin a message in a Discord channel.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["channel_id", "message_id"],
        types: { channel_id: "string", message_id: "string" },
      },
      handler: async (ctx, args) => {
        const connection = discordConnection(ctx);
        const channelId = validateId(requiredString(args, "channel_id"), "channel_id");
        const messageId = validateId(requiredString(args, "message_id"), "message_id");
        await getGuildChannel(ctx, connection, channelId, [0, 5, 15]);
        const message = await discordApi(
          ctx,
          connection,
          `/channels/${channelId}/messages/${messageId}`,
        );
        if (!isRecord(message) || message.channel_id !== channelId) {
          throw new Error("The message does not belong to the specified channel.");
        }
        await discordApi(
          ctx,
          connection,
          `/channels/${channelId}/pins/${messageId}`,
          "DELETE",
        );
        return { status: "ok", channel_id: channelId, message_id: messageId };
      },
    },
  ];
}
