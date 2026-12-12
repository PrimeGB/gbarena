import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function compile(path) {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadModule(path, requireFn = require) {
  const exports = {};
  new Function("require", "exports", compile(path))(requireFn, exports);
  return exports;
}

const logic = loadModule("discord-gateway/src/logic.ts");
const { computeIntents, cleanMention, decideMessage, backoffMs, INTENT_GUILDS, INTENT_GUILD_MESSAGES, INTENT_MESSAGE_CONTENT } = logic;

const BOT = "1576654331413930226";
const GUILD = "1508229536058183791";
const USER = "1508229536058183792";
const CHANNEL = "1508229536058183793";
const TRIGGER_ROLE = "1508229536058183794";
const OTHER_ROLE = "1508229536058183795";

test("intents combine guilds and messages, with message content only when enabled", () => {
  assert.equal(computeIntents(true), INTENT_GUILDS | INTENT_GUILD_MESSAGES | INTENT_MESSAGE_CONTENT);
  assert.equal(computeIntents(false), INTENT_GUILDS | INTENT_GUILD_MESSAGES);
  assert.equal(computeIntents(false) & INTENT_MESSAGE_CONTENT, 0);
});

test("cleanMention strips both mention forms and collapses whitespace", () => {
  assert.equal(cleanMention(`<@${BOT}> hello <@!${BOT}>  world `, BOT), "hello world");
  assert.equal(cleanMention("<@1508229536058183799> keep others", BOT), "<@1508229536058183799> keep others");
  assert.equal(cleanMention(`<@&${TRIGGER_ROLE}> hello`, null, [TRIGGER_ROLE]), "hello");
  assert.equal(cleanMention(`<@&${OTHER_ROLE}> keep other roles`, null, [TRIGGER_ROLE]), `<@&${OTHER_ROLE}> keep other roles`);
  assert.equal(cleanMention("no mention", null), "no mention");
});

test("guild messages need a bot mention; mentions answer with cleaned content", () => {
  const base = { author: { id: USER }, guild_id: GUILD, channel_id: CHANNEL };
  assert.deepEqual(decideMessage({ ...base, content: "hello" }, { botUserId: BOT, guildId: GUILD }),
    { type: "ignore", reason: "not_mentioned" });
  assert.deepEqual(decideMessage({ ...base, content: `<@${BOT}> what is a ladder?` }, { botUserId: BOT, guildId: GUILD }),
    { type: "answer", userId: USER, channelId: CHANNEL, guildId: GUILD, content: "what is a ladder?" });
  assert.deepEqual(decideMessage({ ...base, content: `<@!${BOT}>` }, { botUserId: BOT, guildId: GUILD }),
    { type: "bare_mention", userId: USER, channelId: CHANNEL, guildId: GUILD });
  // Mention delivered via mentions array even when content is empty (intent limitation).
  assert.deepEqual(decideMessage({ ...base, content: "", mentions: [{ id: BOT }] }, { botUserId: BOT, guildId: GUILD }),
    { type: "bare_mention", userId: USER, channelId: CHANNEL, guildId: GUILD });
});

test("guild messages accept only explicitly configured trigger-role mentions", () => {
  const base = { author: { id: USER }, guild_id: GUILD, channel_id: CHANNEL };
  const opts = { botUserId: BOT, guildId: GUILD, triggerRoleIds: [TRIGGER_ROLE] };

  assert.deepEqual(decideMessage({
    ...base,
    content: `<@&${TRIGGER_ROLE}> what is a ladder?`,
    mention_roles: [TRIGGER_ROLE],
  }, opts), {
    type: "answer",
    userId: USER,
    channelId: CHANNEL,
    guildId: GUILD,
    content: "what is a ladder?",
  });
  assert.deepEqual(decideMessage({
    ...base,
    content: "",
    mention_roles: [TRIGGER_ROLE],
  }, opts), {
    type: "bare_mention",
    userId: USER,
    channelId: CHANNEL,
    guildId: GUILD,
  });
  assert.deepEqual(decideMessage({
    ...base,
    content: `<@&${OTHER_ROLE}> what is a ladder?`,
    mention_roles: [OTHER_ROLE],
  }, opts), { type: "ignore", reason: "not_mentioned" });
  assert.deepEqual(decideMessage({
    ...base,
    content: `<@&${TRIGGER_ROLE}> what is a ladder?`,
    mention_roles: [TRIGGER_ROLE],
  }, { botUserId: BOT, guildId: GUILD }), { type: "ignore", reason: "not_mentioned" });
});

test("bots, self, foreign guilds and empty DMs are ignored", () => {
  const base = { guild_id: GUILD, channel_id: CHANNEL, content: `<@${BOT}> hi` };
  assert.equal(decideMessage({ ...base, author: { id: USER, bot: true } }, { botUserId: BOT, guildId: GUILD }).type, "ignore");
  assert.equal(decideMessage({ ...base, author: { id: BOT } }, { botUserId: BOT, guildId: GUILD }).type, "ignore");
  assert.deepEqual(decideMessage({ ...base, guild_id: "1508229536058183799", author: { id: USER } }, { botUserId: BOT, guildId: GUILD }),
    { type: "ignore", reason: "wrong_guild" });
  assert.deepEqual(decideMessage({ author: { id: USER }, channel_id: CHANNEL, content: "  " }, { botUserId: BOT, guildId: GUILD }),
    { type: "ignore", reason: "empty_dm" });
});

test("DMs with text are answered without a mention", () => {
  assert.deepEqual(
    decideMessage({ author: { id: USER }, channel_id: CHANNEL, content: "any ladders tonight?" }, { botUserId: BOT, guildId: GUILD }),
    { type: "answer", userId: USER, channelId: CHANNEL, guildId: null, content: "any ladders tonight?" },
  );
});

test("backoff doubles from 1s and caps at 60s plus jitter", () => {
  const noJitter = () => 0;
  assert.equal(backoffMs(0, noJitter), 1000);
  assert.equal(backoffMs(1, noJitter), 2000);
  assert.equal(backoffMs(3, noJitter), 8000);
  assert.equal(backoffMs(20, noJitter), 60000);
  const jittered = backoffMs(2, () => 1);
  assert.ok(jittered >= 4000 && jittered <= 5000);
});

// --- Internal gateway endpoint (app/api/discord/gateway/route.ts) ---

const discordLib = loadModule("lib/discord.ts");
const SECRET = "test-gateway-secret-value-0123456789ab";

function endpointHarness({ secret = SECRET, limited = false, isStaff = false } = {}) {
  const brainCode = compile("lib/discordBrain.ts");
  function loadBrain(requireFn) {
    const brain = {};
    new Function("require", "exports", brainCode)(requireFn, brain);
    return brain;
  }
  const limitKeys = [];
  let brainCalls = 0;
  const env = {
    GATEWAY_INTERNAL_SECRET: secret,
    DISCORD_AI_LIMIT: {
      limit: async ({ key }) => { limitKeys.push(key); return { success: !limited }; },
    },
  };
  function req(name) {
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () => ({ env, ctx: {} }) };
    if (name === "@/lib/discord") return discordLib;
    if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@supabase/supabase-js") return { createClient: () => { throw new Error("unused"); } };
    if (name === "@/lib/aiMemory") return {};
    if (name === "@/lib/aiPrompt") return {
      buildAiSystemPrompt: () => "sys", formatAiReference: () => "",
      formatToolCatalog: () => "", AI_AGENT_TOOL_INSTRUCTIONS: "",
    };
    if (name === "@/lib/ai/projectContext") return { getProjectContext: async () => "ctx" };
    if (name === "@/lib/ai/model") return { createModelClient: () => ({ config: { configured: true, missing: [] } }) };
    if (name === "@/lib/aiTools") return {
      resolveIdentity: async () => ({ isStaff, isFounder: isStaff, permissions: isStaff ? ["staff_access"] : [] }),
      buildContext: () => ({ registry: { list: () => [] }, ctx: {} }),
      createRunController: () => new AbortController(),
      releaseRun: () => {},
      runAgentLoop: async () => { brainCalls += 1; return { reply: "Brain answer", trace: [] }; },
    };
    if (name === "@/lib/aiTools/security") return { redactSecrets: (v) => v };
    if (name === "@/lib/ai/workspace") return {};
    throw new Error(`Unexpected module: ${name}`);
  }
  const route = {};
  new Function("require", "exports", compile("app/api/discord/gateway/route.ts"))(req, route);
  return { route, limitKeys, get brainCalls() { return brainCalls; } };
}

function gatewayRequest(body, secretHeader = SECRET) {
  return new Request("https://example.test/api/discord/gateway", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(secretHeader ? { "x-gb-gateway-secret": secretHeader } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const validEvent = { discord_user_id: USER, channel_id: CHANNEL, guild_id: GUILD, content: "what is a ladder?" };

test("gateway endpoint fails closed without a configured secret", async () => {
  const { route } = endpointHarness({ secret: "short" });
  const res = await route.POST(gatewayRequest(validEvent));
  assert.equal(res.status, 503);
});

test("gateway endpoint rejects wrong or missing secrets", async () => {
  const { route } = endpointHarness();
  assert.equal((await route.POST(gatewayRequest(validEvent, "wrong-secret-wrong-secret-012345"))).status, 401);
  assert.equal((await route.POST(gatewayRequest(validEvent, null))).status, 401);
});

test("gateway endpoint validates payload and guild", async () => {
  const { route } = endpointHarness();
  assert.equal((await route.POST(gatewayRequest({ ...validEvent, content: "  " }))).status, 400);
  assert.equal((await route.POST(gatewayRequest({ ...validEvent, discord_user_id: "abc" }))).status, 400);
  assert.equal((await route.POST(gatewayRequest({ ...validEvent, guild_id: "1508229536058183799" }))).status, 403);
  assert.equal((await route.POST(gatewayRequest("{broken json"))).status, 400);
});

test("gateway endpoint runs the shared brain and rate-limits per Discord user", async () => {
  const harness = endpointHarness({ isStaff: true });
  const { route, limitKeys } = harness;
  const res = await route.POST(gatewayRequest(validEvent));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reply: "Brain answer" });
  assert.deepEqual(limitKeys, [`gb-ai:${USER}`]);
  assert.equal(harness.brainCalls, 1);
});

test("gateway endpoint does not run the AI for unlinked nonstaff users", async () => {
  const { route, brainCalls } = endpointHarness();
  const res = await route.POST(gatewayRequest(validEvent));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    reply: "GB-AI in Discord is reserved for linked GameBattles staff operations.",
  });
  assert.equal(brainCalls, 0);
});

test("gateway endpoint surfaces the brain rate-limit reply", async () => {
  const { route } = endpointHarness({ limited: true });
  const res = await route.POST(gatewayRequest(validEvent));
  assert.equal(res.status, 200);
  assert.match((await res.json()).reply, /wait a minute/);
});

test("Gateway connects with an outbound WebSocket and reconnects after close", async () => {
  const sockets = [];
  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = MockWebSocket.CONNECTING;
      this.binaryType = "blob";
      this.listeners = new Map();
      this.sent = [];
      sockets.push(this);
    }

    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    emit(type, event) {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }

    send(payload) {
      if (this.readyState !== MockWebSocket.OPEN) throw new Error("socket not open");
      this.sent.push(payload);
    }

    close(code, reason) {
      this.readyState = MockWebSocket.CLOSED;
      this.emit("close", { code, reason, wasClean: false });
    }
  }

  const values = new Map();
  let nextAlarm = 0;
  const state = {
    storage: {
      get: async (key) => values.get(key),
      put: async (key, value) => { values.set(key, value); },
      delete: async (key) => values.delete(key),
      setAlarm: async (time) => { nextAlarm = time; },
    },
  };
  const env = {
    GATEWAY: {},
    DISCORD_BOT_TOKEN: "test.token-value",
    GATEWAY_INTERNAL_SECRET: "test-gateway-secret",
  };
  const worker = {};
  const workerCode = compile("discord-gateway/src/index.ts");
  new Function("require", "exports", "WebSocket", "fetch", "console", workerCode)(
    (name) => {
      if (name === "./logic") return logic;
      throw new Error(`Unexpected module: ${name}`);
    },
    worker,
    MockWebSocket,
    async (url) => {
      assert.equal(url, "https://discord.com/api/v10/gateway/bot");
      return Response.json({ url: "wss://gateway.discord.gg" });
    },
    { log: () => {} },
  );

  const gateway = new worker.DiscordGateway(state, env);
  await gateway.alarm();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, "wss://gateway.discord.gg?v=10&encoding=json");
  assert.equal(sockets[0].listeners.has("message"), true);

  sockets[0].readyState = MockWebSocket.OPEN;
  sockets[0].emit("open", {});
  sockets[0].emit("message", {
    data: JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(sockets[0].sent[0]).op, 2);

  sockets[0].close(1006, "network lost");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(values.get("failures"), 1);
  assert.ok(nextAlarm > Date.now());
  await gateway.alarm();
  assert.equal(sockets.length, 2);

  await state.storage.put("content_intent", false);
  await state.storage.put("session_id", "old-session");
  await state.storage.put("resume_url", "wss://old-gateway.discord.gg");
  await state.storage.put("seq", 42);
  const kicked = await gateway.fetch(new Request("https://gateway.internal/kick", {
    method: "POST",
    headers: { "x-gb-gateway-secret": "test-gateway-secret" },
  }));
  assert.equal(kicked.status, 200);
  assert.equal(await state.storage.get("content_intent"), true);
  assert.equal(await state.storage.get("session_id"), undefined);
  assert.equal(await state.storage.get("resume_url"), undefined);
  assert.equal(await state.storage.get("seq"), undefined);
  await new Promise((resolve) => setImmediate(resolve));
  await gateway.alarm();
  assert.equal(sockets.length, 3);
  sockets[2].readyState = MockWebSocket.OPEN;
  sockets[2].emit("open", {});
  sockets[2].emit("message", {
    data: JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(sockets[2].sent[0]).d.intents, computeIntents(true));
});
