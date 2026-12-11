import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const GUILD_ID = "1508229536058183791";
const CHANNEL_ID = "1508548224288423958";
const ROLE_ID = "1580703996040052927";
const MESSAGE_ID = "1508547942187798529";

function loadManagementTools(fetchJson) {
  const source = readFileSync(
    new URL("../lib/aiTools/adapters/discord-management.ts", import.meta.url),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const moduleObject = { exports: {} };
  const dependencies = {
    "./http": { fetchJson },
    "./integrations": {
      discordConnection: () => ({
        guild: GUILD_ID,
        headers: {
          Authorization: "Bot test-token",
          "Content-Type": "application/json",
        },
      }),
      isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
      isGuildChannel: (value, guild, types) =>
        value !== null &&
        typeof value === "object" &&
        value.guild_id === guild &&
        /^\d{17,20}$/.test(value.id) &&
        types.includes(value.type),
    },
  };
  const requireDependency = (name) => {
    if (!(name in dependencies)) {
      throw new Error(`Unexpected module import: ${name}`);
    }
    return dependencies[name];
  };
  new Function("require", "exports", "module", compiled)(
    requireDependency,
    moduleObject.exports,
    moduleObject,
  );
  return moduleObject.exports.discordManagementTools();
}

function findTool(tools, name) {
  const tool = tools.find((item) => item.name === name);
  assert.ok(tool, `expected ${name} to be registered`);
  return tool;
}

test("Discord security-sensitive management tools require Founder confirmation", () => {
  const tools = loadManagementTools(async () => ({}));
  for (const name of [
    "discord_delete_channel",
    "discord_set_channel_overwrite",
    "discord_delete_role",
    "discord_set_role_permissions",
    "discord_add_member_role",
    "discord_remove_member_role",
  ]) {
    const tool = findTool(tools, name);
    assert.equal(tool.approval, "founder_confirm", name);
    assert.equal(tool.permission, "founder", name);
  }
});

test("channel overwrite preserves unrelated bits and writes send and pin permission bits", async () => {
  const requests = [];
  const tools = loadManagementTools(async (_ctx, url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`/guilds/${GUILD_ID}/roles`)) {
      return [{ id: ROLE_ID }];
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}`)) {
      return {
        id: CHANNEL_ID,
        guild_id: GUILD_ID,
        type: 0,
        permission_overwrites: [
          { id: ROLE_ID, type: 0, allow: "1024", deny: "0" },
        ],
      };
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}/permissions/${ROLE_ID}`)) {
      return {};
    }
    throw new Error(`Unexpected request: ${url}`);
  });

  const result = await findTool(tools, "discord_set_channel_overwrite").handler({}, {
    channel_id: CHANNEL_ID,
    target_id: ROLE_ID,
    target_type: "role",
    allow: ["send_messages", "pin_messages"],
  });

  assert.equal(result.status, "ok");
  const write = requests.find(({ init }) => init.method === "PUT");
  assert.ok(write);
  assert.equal(
    write.url,
    `https://discord.com/api/v10/channels/${CHANNEL_ID}/permissions/${ROLE_ID}`,
  );
  assert.deepEqual(JSON.parse(write.init.body), {
    type: 0,
    allow: "2251799813688320",
    deny: "0",
  });
});

test("channel management overrides remain Founder-confirmed", async () => {
  const requests = [];
  const tools = loadManagementTools(async (_ctx, url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`/guilds/${GUILD_ID}/roles`)) {
      return [{ id: ROLE_ID }];
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}`)) {
      return { id: CHANNEL_ID, guild_id: GUILD_ID, type: 0, permission_overwrites: [] };
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}/permissions/${ROLE_ID}`)) {
      return {};
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const tool = findTool(tools, "discord_set_channel_overwrite");

  await tool.handler({}, {
    channel_id: CHANNEL_ID,
    target_id: ROLE_ID,
    target_type: "role",
    allow: ["manage_channels"],
  });

  const write = requests.find(({ init }) => init.method === "PUT");
  assert.ok(write);
  assert.deepEqual(JSON.parse(write.init.body), {
    type: 0,
    allow: "16",
    deny: "0",
  });
});

test("channel overwrite refuses elevated permissions without writing", async () => {
  const requests = [];
  const tools = loadManagementTools(async (_ctx, url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`/guilds/${GUILD_ID}/roles`)) {
      return [{ id: ROLE_ID }];
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}`)) {
      return {
        id: CHANNEL_ID,
        guild_id: GUILD_ID,
        type: 0,
        permission_overwrites: [],
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  });

  for (const permission of ["administrator", "constructor", "__proto__"]) {
    await assert.rejects(
      findTool(tools, "discord_set_channel_overwrite").handler({}, {
        channel_id: CHANNEL_ID,
        target_id: ROLE_ID,
        target_type: "role",
        allow: [permission],
      }),
      /unsupported permission/,
    );
  }
  assert.equal(requests.some(({ init }) => init.method === "PUT"), false);
});

test("role creation always starts with no Discord permissions", async () => {
  let request;
  const tools = loadManagementTools(async (_ctx, url, init) => {
    request = { url, init };
    return { id: ROLE_ID, name: "Community Helper" };
  });

  const result = await findTool(tools, "discord_create_role").handler({}, {
    name: "Community Helper",
  });

  assert.equal(result.id, ROLE_ID);
  assert.equal(request.url, `https://discord.com/api/v10/guilds/${GUILD_ID}/roles`);
  assert.equal(request.init.method, "POST");
  assert.deepEqual(JSON.parse(request.init.body), {
    name: "Community Helper",
    permissions: "0",
    color: 0,
    hoist: false,
    mentionable: false,
  });
});

test("role permission changes preserve unrelated bits and require approval for management permissions", async () => {
  const requests = [];
  const tools = loadManagementTools(async (_ctx, url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`/guilds/${GUILD_ID}/roles`) && init.method === "GET") {
      return [{ id: ROLE_ID, permissions: "1024", managed: false }];
    }
    if (url.endsWith(`/guilds/${GUILD_ID}/roles/${ROLE_ID}`) && init.method === "PATCH") {
      return { id: ROLE_ID, permissions: JSON.parse(init.body).permissions };
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const tool = findTool(tools, "discord_set_role_permissions");

  const result = await tool.handler({}, {
    role_id: ROLE_ID,
    allow: ["send_messages", "pin_messages"],
  });

  assert.equal(result.permissions, "2251799813688320");
  const write = requests.find(({ init }) => init.method === "PATCH");
  assert.ok(write);
  assert.deepEqual(JSON.parse(write.init.body), {
    permissions: "2251799813688320",
  });

  const elevated = await tool.handler({}, {
    role_id: ROLE_ID,
    allow: ["manage_channels", "manage_roles"],
  });
  assert.equal(elevated.permissions, "268436496");

  await assert.rejects(
    tool.handler({}, {
      role_id: ROLE_ID,
      allow: ["administrator"],
    }),
    /unsupported permission/,
  );
  assert.equal(
    requests.filter(({ init }) => init.method === "PATCH").length,
    2,
  );
});

test("pinning validates the message channel and uses Discord's pin endpoint", async () => {
  const requests = [];
  const tools = loadManagementTools(async (_ctx, url, init) => {
    requests.push({ url, init });
    if (url.endsWith(`/channels/${CHANNEL_ID}`)) {
      return { id: CHANNEL_ID, guild_id: GUILD_ID, type: 0 };
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}/messages/${MESSAGE_ID}`)) {
      return { id: MESSAGE_ID, channel_id: CHANNEL_ID };
    }
    if (url.endsWith(`/channels/${CHANNEL_ID}/pins/${MESSAGE_ID}`)) {
      return {};
    }
    throw new Error(`Unexpected request: ${url}`);
  });

  const result = await findTool(tools, "discord_pin_message").handler({}, {
    channel_id: CHANNEL_ID,
    message_id: MESSAGE_ID,
  });

  assert.equal(result.status, "ok");
  assert.equal(
    requests.some(
      ({ url, init }) =>
        url === `https://discord.com/api/v10/channels/${CHANNEL_ID}/pins/${MESSAGE_ID}` &&
        init.method === "PUT",
    ),
    true,
  );
});
