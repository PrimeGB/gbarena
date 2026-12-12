import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const exports = {};
const compiled = ts.transpileModule(readFileSync("lib/discord.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
new Function("require", "exports", compiled)(require, exports);
const { DISCORD_APPLICATION_ID, DISCORD_GUILD_ID, verifyDiscordSignature,
  parseDiscordInteraction, discordCommandAction, discordMessage, registerDiscordCommands,
  inspectDiscordConnection } = exports;

const command = (name, options, permissions = "32") => ({
  type: 2,
  application_id: DISCORD_APPLICATION_ID,
  guild_id: DISCORD_GUILD_ID,
  token: "interaction-token",
  member: { permissions, user: { id: "1508229536058183792" } },
  data: { name, options },
});

test("Ed25519 verification authenticates exact raw bytes and rejects tampering and stale timestamps", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const timestamp = "1795970000";
  const now = Number(timestamp) * 1000;
  const body = JSON.stringify({ type: 1 });
  const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");
  assert.equal(verifyDiscordSignature(body, timestamp, signature, now, key), true);
  assert.equal(verifyDiscordSignature(body + " ", timestamp, signature, now, key), false);
  assert.equal(verifyDiscordSignature(body, timestamp, signature, now + 301000, key), false);
  assert.equal(verifyDiscordSignature(body, timestamp, signature, now - 301000, key), false);
  assert.equal(verifyDiscordSignature(body, timestamp, "invalid", now, key), false);
  assert.equal(verifyDiscordSignature(body, null, signature, now, key), false);
});

test("payload parsing rejects another application, another guild, DMs and malformed continuation tokens", () => {
  const value = command("gb", [{ name: "ping", type: 1 }]);
  assert.ok(parseDiscordInteraction(value));
  assert.equal(parseDiscordInteraction({ ...value, application_id: "other" }), null);
  assert.equal(parseDiscordInteraction({ ...value, guild_id: "other" }), null);
  assert.equal(parseDiscordInteraction({ ...value, guild_id: undefined }), null);
  assert.equal(parseDiscordInteraction({ ...value, token: "../redirect" }), null);
  assert.equal(parseDiscordInteraction({ ...value, member: { permissions: "NaN", user: {} } }), null);
  assert.equal(parseDiscordInteraction({ ...value, data: { name: "gb", options: "invalid" } }), null);
  assert.deepEqual(parseDiscordInteraction({ type: 1, application_id: DISCORD_APPLICATION_ID }),
    { type: 1, application_id: DISCORD_APPLICATION_ID });
});

test("AI runs only for approved staff permissions and bounded questions; major actions have no handler", () => {
  const options = [{ name: "question", type: 3, value: "Explain ladder matches" }];
  assert.equal(discordCommandAction(command("gb-ai", options, "0")).question, undefined);
  assert.equal(discordCommandAction(command("gb-ai", options)).question, options[0].value);
  assert.equal(discordCommandAction(command("gb-ai", options, "8")).question, options[0].value);
  assert.equal(discordCommandAction(command("gb-ai", [{ ...options[0], value: "x".repeat(1001) }])).question, undefined);
  assert.equal(discordCommandAction(command("gb-ai", [{ ...options[0], value: " " }])).question, undefined);
  assert.equal(discordCommandAction(command("gb-ai", [...options, options[0]])).question, undefined);
  assert.equal(discordCommandAction(command("ban", [])).question, undefined);
  assert.equal(discordCommandAction(command("gb", [{ name: "ping", type: 1 }])).reply.data.flags, 64);
});

test("Discord output is bounded and never pings users or roles", () => {
  const message = discordMessage("@everyone " + "x".repeat(2500));
  assert.equal(message.content.length, 2000);
  assert.deepEqual(message.allowed_mentions, { parse: [] });
});

test("community guidance is available without staff access and remains private", () => {
  for (const [name, path] of [
    ["start", "/getting-started"], ["ladders", "/ladders"], ["teams", "/team-hub"],
    ["matches", "/matches/finder"], ["tournaments", "/tournaments"], ["support", "/support"],
  ]) {
    const result = discordCommandAction(command("gb", [{ name, type: 1 }], "0"));
    assert.equal(result.reply.data.flags, 64);
    assert.ok(result.reply.data.content.includes(`https://gamebattles.app${path}`));
    assert.deepEqual(result.reply.data.allowed_mentions, { parse: [] });
  }
});

test("registration upserts each named guild command without bulk deleting and reports upstream failure", async () => {
  const calls = [];
  await registerDiscordCommands("private-test-token", async (url, init) => {
    calls.push({ url, init });
    return new Response("{}", { status: 200 });
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ url, init }) => url.includes(`/guilds/${DISCORD_GUILD_ID}/commands`) && init.method === "POST"));
  assert.deepEqual(calls.map(({ init }) => JSON.parse(init.body).name), ["gb", "gb-ai"]);
  await assert.rejects(registerDiscordCommands("private-test-token", async () =>
    new Response("", { status: 401 })), /registration failed \(401\)/);
});

test("connection inspection authenticates the bot and applies channel permission overrides", async () => {
  const roleId = "1508229536058183793";
  const fixtures = {
    "/users/@me": { id: DISCORD_APPLICATION_ID, bot: true },
    [`/guilds/${DISCORD_GUILD_ID}`]: { id: DISCORD_GUILD_ID },
    [`/guilds/${DISCORD_GUILD_ID}/members/${DISCORD_APPLICATION_ID}`]: { roles: [roleId] },
    [`/guilds/${DISCORD_GUILD_ID}/roles`]: [
      { id: DISCORD_GUILD_ID, permissions: "1024" },
      { id: roleId, permissions: "67584" },
    ],
    [`/guilds/${DISCORD_GUILD_ID}/channels`]: [{
      id: "1508229536058183794", name: "test", type: 0,
      permission_overwrites: [
        { id: DISCORD_GUILD_ID, type: 0, deny: "1024", allow: "0" },
        { id: roleId, type: 0, deny: "2048", allow: "1024" },
        { id: DISCORD_APPLICATION_ID, type: 1, deny: "0", allow: "2048" },
      ],
    }],
    [`/applications/${DISCORD_APPLICATION_ID}/guilds/${DISCORD_GUILD_ID}/commands`]: [
      { name: "gb", options: [{ name: "ping", type: 1 }] },
    ],
  };
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    const path = new URL(url).pathname.replace(/^\/api\/v10/, "");
    return Response.json(fixtures[path]);
  };
  const status = await inspectDiscordConnection("test-token", fetcher);
  assert.equal(status.authenticated, true);
  assert.deepEqual(status.channels[0], {
    id: "1508229536058183794", name: "test", type: 0, view: true,
    send: true, history: true, manageChannels: false,
  });
  assert.equal(status.commands[0].registered, true);
  assert.ok(status.commands[0].missingOptions.includes("start"));
  assert.equal(status.commands[1].registered, false);
  assert.ok(calls.every(({ init }) => init.headers.Authorization === "Bot test-token" && init.redirect === "error"));
  assert.doesNotMatch(JSON.stringify(status), /test-token/);
  fixtures["/users/@me"] = { id: "other", bot: true };
  await assert.rejects(inspectDiscordConnection("test-token", fetcher), /does not match/);
  await assert.rejects(inspectDiscordConnection("test-token", async () =>
    new Response("", { status: 401 })), /connection check failed \(401\)/);
  await assert.rejects(inspectDiscordConnection("test-token", async () => {
    throw new Error("private-test-token");
  }), /^Error: Discord API is unreachable or timed out\.$/);
  let requested = false;
  await assert.rejects(inspectDiscordConnection("Bot test-token\n", async () => {
    requested = true;
    return new Response();
  }), /bot token format is invalid/);
  assert.equal(requested, false);
  await assert.rejects(registerDiscordCommands("Bot test-token\n"), /bot token format is invalid/);
});

const routeCode = ts.transpileModule(readFileSync("app/api/discord/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const brainCode = ts.transpileModule(readFileSync("lib/discordBrain.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function loadBrain(requireFn) {
  const brain = {};
  new Function("require", "exports", brainCode)(requireFn, brain);
  return brain;
}

function sharedAiModules(name, inference) {
  if (name === "@supabase/supabase-js") return { createClient: () => { throw new Error("No database configured in this fixture"); } };
  if (name === "@/lib/aiMemory") return {};
  if (name === "@/lib/ai/workspace") return {};
  if (name === "@/lib/aiPrompt") return {
    buildAiSystemPrompt: () => "Shared system prompt", formatAiReference: () => "",
    formatToolCatalog: () => "", AI_AGENT_TOOL_INSTRUCTIONS: "",
  };
  if (name === "@/lib/ai/projectContext") return { getProjectContext: async () => "" };
  if (name === "@/lib/ai/model") return { createModelClient: () => ({ config: { configured: true }, chat: inference }) };
  if (name === "@/lib/aiTools") return {
    resolveIdentity: async () => ({ isStaff: true }),
    buildContext: () => ({ registry: { list: () => [] }, ctx: {} }),
    createRunController: () => new AbortController(), releaseRun: () => {},
    runAgentLoop: async ({ model, messages, ctx }) => {
      assert.equal(ctx.signal.aborted, false);
      return { reply: await model.chat(messages), trace: [] };
    },
  };
  if (name === "@/lib/aiTools/security") return { redactSecrets: (value) => value };
  throw new Error(`Unexpected module: ${name}`);
}

test("AI interactions acknowledge privately before inference and deliver bounded answers without private context", async () => {
  const pending = [];
  const delivered = [];
  let inference;
  const route = {};
  const env = {
    DISCORD_BOT_TOKEN: "private-test-token",
    DISCORD_AI_LIMIT: { limit: async () => ({ success: true }) },
    AI: { run: async (model, inputs) => { inference = { model, inputs }; return { response: "Answer" }; } },
  };
  new Function("require", "exports", "fetch", routeCode)(function req(name) { if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () =>
      ({ env, ctx: { waitUntil: (promise) => pending.push(promise) } }) };
    if (name === "@/lib/discord") return { ...exports, verifyDiscordSignature: () => true };
    return sharedAiModules(name, async (messages) => {
      inference = { inputs: { messages } };
      return "Answer";
    });
  }, route, async (url, init) => {
    delivered.push({ url, body: JSON.parse(init.body) });
    return new Response("{}", { status: 200 });
  });
  const response = await route.POST(new Request("https://test.invalid/api/discord", {
    method: "POST",
    body: JSON.stringify(command("gb-ai", [{ name: "question", type: 3, value: "Explain ladders" }])),
  }));
  assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
  await Promise.all(pending);
  assert.equal(inference.inputs.messages[1].content, "Explain ladders");
  assert.ok(!JSON.stringify(inference.inputs).includes("1508229536058183792"));
  assert.equal(delivered[0].body.content, "Answer");
  assert.deepEqual(delivered[0].body.allowed_mentions, { parse: [] });
  assert.ok(delivered[0].url.endsWith("/messages/@original"));
});

test("rate-limited AI interactions do not call the model and report the limit in Discord", async () => {
  const pending = [];
  let calls = 0;
  let message;
  const route = {};
  new Function("require", "exports", "fetch", routeCode)(function req(name) { if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () => ({
      env: {
        DISCORD_BOT_TOKEN: "private-test-token",
        DISCORD_AI_LIMIT: { limit: async () => ({ success: false }) },
        AI: { run: async () => { calls++; return { response: "Unexpected" }; } },
      },
      ctx: { waitUntil: (promise) => pending.push(promise) },
    }) };
    if (name === "@/lib/discord") return { ...exports, verifyDiscordSignature: () => true };
    return sharedAiModules(name, async () => { calls++; return "Unexpected"; });
  }, route, async (url, init) => {
    message = JSON.parse(init.body);
    return new Response("{}", { status: 200 });
  });
  await route.POST(new Request("https://test.invalid/api/discord", {
    method: "POST",
    body: JSON.stringify(command("gb-ai", [{ name: "question", type: 3, value: "Explain ladders" }])),
  }));
  await Promise.all(pending);
  assert.equal(calls, 0);
  assert.match(message.content, /wait a minute/);
});

test("Discord chat fails closed before model or Workers AI inference without verified zero-cost billing", async () => {
  const pending = [];
  const delivered = [];
  let modelCreations = 0;
  let cloudflareCalls = 0;
  const route = {};
  const env = {
    DISCORD_BOT_TOKEN: "private-test-token",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-only-service-key",
    DISCORD_AI_LIMIT: { limit: async () => ({ success: true }) },
    AI: { run: async () => { cloudflareCalls += 1; return { response: "must not run" }; } },
  };
  new Function("require", "exports", "fetch", routeCode)(function req(name) { if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () =>
      ({ env, ctx: { waitUntil: (promise) => pending.push(promise) } }) };
    if (name === "@/lib/discord") return { ...exports, verifyDiscordSignature: () => true };
    if (name === "@supabase/supabase-js") return { createClient: () => ({}) };
    if (name === "@/lib/ai/workspace") return {
      runtimeModel: async () => ({
        blocked: "No inference provider has independently verified, enforceable zero-cost billing.",
      }),
    };
    if (name === "@/lib/ai/model") return {
      createModelClient: () => {
        modelCreations += 1;
        throw new Error("Must not create a model client.");
      },
    };
    if (name === "@/lib/aiMemory") return {};
    if (name === "@/lib/aiPrompt") return {};
    if (name === "@/lib/ai/projectContext") return {};
    if (name === "@/lib/aiTools") return {};
    if (name === "@/lib/aiTools/security") return { redactSecrets: (value) => value };
    throw new Error(`Unexpected module: ${name}`);
  }, route, async (url, init) => {
    delivered.push({ url, body: JSON.parse(init.body) });
    return new Response("{}", { status: 200 });
  });
  const response = await route.POST(new Request("https://example.test/api/discord", {
    method: "POST",
    body: JSON.stringify(command("gb-ai", [{ name: "question", type: 3, value: "safe test" }])),
  }));
  assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
  await Promise.all(pending);
  assert.equal(modelCreations, 0);
  assert.equal(cloudflareCalls, 0);
  assert.match(delivered[0].body.content, /could not generate an answer/i);
});

test("unlinked Discord users never receive shared knowledge or private project context", async () => {
  const pending = [];
  let memoryReads = 0;
  let projectContextReads = 0;
  const admin = { rpc: async (name) => {
    assert.equal(name, "gb_discord_linked_user");
    return { data: null, error: null };
  } };
  const route = {};
  new Function("require", "exports", "fetch", routeCode)(function req(name) { if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () => ({
      env: {
        DISCORD_BOT_TOKEN: "private-test-token",
        NEXT_PUBLIC_SUPABASE_URL: "https://example.test",
        SUPABASE_SERVICE_ROLE_KEY: "test-only-key",
        DISCORD_AI_LIMIT: { limit: async () => ({ success: true }) },
      },
      ctx: { waitUntil: (promise) => pending.push(promise) },
    }) };
    if (name === "@/lib/discord") return { ...exports, verifyDiscordSignature: () => true };
    if (name === "@supabase/supabase-js") return { createClient: () => admin };
    if (name === "@/lib/ai/workspace") return { runtimeModel: async (_client, env) => ({ env, blocked: null }) };
    if (name === "@/lib/aiMemory") return { recallKnowledge: async () => { memoryReads++; return []; } };
    if (name === "@/lib/ai/projectContext") return { getProjectContext: async () => { projectContextReads++; return ""; } };
    if (name === "@/lib/aiTools") return {
      ...sharedAiModules(name, async () => "Public answer"),
      resolveIdentity: async () => ({ isStaff: false, isFounder: false }),
    };
    return sharedAiModules(name, async () => "Public answer");
  }, route, async () => Response.json({}));
  await route.POST(new Request("https://example.test/api/discord", {
    method: "POST", body: JSON.stringify(command("gb-ai", [{ name: "question", type: 3, value: "Tell me about the private project" }])),
  }));
  await Promise.all(pending);
  assert.equal(memoryReads, 0);
  assert.equal(projectContextReads, 0);
});

test("linked Founder Discord turns use the web workspace and append both messages atomically", async () => {
  const pending = [];
  const writes = [];
  let inferred;
  const admin = {
    rpc: async (name, args) => {
      if (name === "gb_discord_linked_user") {
        assert.deepEqual(args, { p_discord_id: "1508229536058183792" });
        return { data: "founder", error: null };
      }
      writes.push({ name, args });
      return { data: { conversationId: "shared-workspace" }, error: null };
    },
  };
  const route = {};
  new Function("require", "exports", "fetch", routeCode)(function req(name) { if (name === "@/lib/discordBrain") return loadBrain(req);
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () => ({
      env: {
        DISCORD_BOT_TOKEN: "test-only",
        NEXT_PUBLIC_SUPABASE_URL: "https://example.test",
        SUPABASE_SERVICE_ROLE_KEY: "test-only",
        DISCORD_AI_LIMIT: { limit: async () => ({ success: true }) },
      },
      ctx: { waitUntil: promise => pending.push(promise) },
    }) };
    if (name === "@/lib/discord") return { ...exports, verifyDiscordSignature: () => true };
    if (name === "@supabase/supabase-js") return { createClient: () => admin };
    if (name === "@/lib/ai/workspace") return {
      runtimeModel: async (_client, env) => ({ env, blocked: null }),
      workspaceHistory: async () => ({
        conversationId: "shared-workspace", lastMessageId: 12,
        messages: [{ role: "user", content: "Previous website question" }, { role: "assistant", content: "Previous website answer" }],
      }),
    };
    if (name === "@/lib/aiMemory") return {
      recallKnowledge: async () => [], logAiActivity: async () => {},
      saveMessage: async () => { throw new Error("Founder turns must not use separate message writes"); },
    };
    if (name === "@/lib/aiTools") return {
      ...sharedAiModules(name, async () => "Shared answer"),
      resolveIdentity: async () => ({ isStaff: true, isFounder: true }),
    };
    return sharedAiModules(name, async messages => { inferred = messages; return "Shared answer"; });
  }, route, async () => Response.json({}));
  await route.POST(new Request("https://example.test/api/discord", {
    method: "POST", body: JSON.stringify(command("gb-ai", [{ name: "question", type: 3, value: "Continue our website conversation" }])),
  }));
  await Promise.all(pending);
  assert.equal(inferred[1].content, "Previous website question");
  assert.deepEqual(writes, [{
    name: "gb_ai_workspace_append_for_actor",
    args: { p_actor: "founder", p_conversation: "shared-workspace", p_expected: 12,
      p_question: "Continue our website conversation", p_answer: "Shared answer" },
  }]);
});
