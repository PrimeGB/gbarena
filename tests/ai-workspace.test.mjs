import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function load(path, modules = {}) {
  const exports = {};
  new Function("require", "exports", ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
    return modules[name];
  }, exports);
  return exports;
}
const model = load("lib/ai/model.ts");
const workspace = load("lib/ai/workspace.ts", { "./model": model });
const id = "11b9b584-2938-4b76-b50b-955bcb6311c2";
function storage(tables) {
  const filters = [];
  return { filters, from(table) {
    const query = {
      select() { return this; }, order() { return this; }, limit() { return this; },
      eq(key, value) { filters.push([table, key, value]); return this; },
      gt(key, value) { filters.push([table, key, value]); return this; },
      in() { return this; },
      single: async () => tables[table],
      then(resolve) { resolve(structuredClone(tables[table])); },
    };
    return query;
  } };
}
test("owned unexpired history is chronological and invalid/unavailable IDs fail explicitly", async () => {
  const client = storage({
    ai_conversations: { data: [{ id }], error: null },
    ai_messages: { data: [{ id: 2, role: "assistant", content: "Answer" }, { id: 1, role: "user", content: "Question" }], error: null },
  });
  const history = await workspace.workspaceHistory(client, "founder", id);
  assert.equal(history.lastMessageId, 2);
  assert.deepEqual(history.messages.map((m) => m.content), ["Question", "Answer"]);
  assert.ok(client.filters.some(([table, key, value]) => table === "ai_conversations" && key === "user_id" && value === "founder"));
  assert.ok(client.filters.some(([, key]) => key === "expires_at"));
  await assert.rejects(workspace.workspaceHistory(client, "founder", "../other"), { status: 400 });
  await assert.rejects(workspace.workspaceHistory(storage({ ai_conversations: { data: [], error: null } }), "founder", id), { status: 404 });
});
test("switching providers isolates generic credentials and rejects self-declared free access", async () => {
  const client = storage({ ai_runtime_config: { data: { provider: "anthropic", model: "test-model", revision: 1 }, error: null } });
  const env = { AI_PROVIDER: "openai", AI_API_KEY: "private-old-key", AI_BASE_URL: "https://ai-gateway.vercel.sh/v1", ANTHROPIC_API_KEY: "private-test-key" };
  const blocked = await workspace.runtimeModel(client, env);
  assert.match(blocked.blocked, /zero-cost/);
  assert.equal(blocked.active.configured, false);
  assert.equal(blocked.env.AI_API_KEY, undefined);
  assert.equal(blocked.env.AI_BASE_URL, undefined);
  assert.equal(env.AI_API_KEY, "private-old-key");
  const spoofed = await workspace.runtimeModel(client, { ...env, GB_AI_FREE_ANTHROPIC_VERIFIED: "1" });
  assert.match(spoofed.blocked, /zero-cost/);
  assert.equal(spoofed.active.configured, false);
  assert.equal(model.getModelConfig({ AI_PROVIDER: "openai", OPENAI_API_KEY: "vck_test-not-a-real-key" }).configured, false);
  assert.equal(model.getModelConfig({ AI_PROVIDER: "openai", OPENAI_API_KEY: "vck_test-not-a-real-key", AI_BASE_URL: "https://ai-gateway.vercel.sh/v1" }).configured, false);
  await assert.rejects(workspace.runtimeModel(storage({ ai_runtime_config: { data: null, error: {} } }), env), /unavailable/);
});
test("shared runtime allows the verified Cloudflare Free plan and blocks unapproved models", async () => {
  const client = storage({
    ai_runtime_config: {
      data: { provider: "cloudflare", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", revision: 2 },
      error: null,
    },
  });
  const runtime = await workspace.runtimeModel(client, {
    NODE_ENV: "production",
    AI_PROVIDER: "openai",
    AI_API_KEY: "previous-provider-key",
    AI_BASE_URL: "https://ai-gateway.vercel.sh/v1",
    AI: { run: async () => ({ response: "mock only" }) },
  });
  assert.equal(runtime.blocked, null);
  assert.equal(runtime.active.provider, "cloudflare");
  assert.equal(runtime.active.configured, true);
  assert.equal(runtime.env.AI_API_KEY, undefined);
  assert.equal(runtime.env.AI_BASE_URL, undefined);
  assert.equal(runtime.providers.find(({ provider }) => provider === "cloudflare").freeVerified, true);

  const paidModel = await workspace.runtimeModel(storage({
    ai_runtime_config: {
      data: { provider: "cloudflare", model: "@cf/zai-org/glm-5.3", revision: 3 },
      error: null,
    },
  }), {
    NODE_ENV: "production",
    AI: { run: async () => { throw new Error("Unapproved inference must not run."); } },
  });
  assert.equal(paidModel.active.configured, false);
});
test("shared runtime blocks Vercel Gateway even when marked verified or no provider override is set", async () => {
  const env = {
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "vck_test-not-a-real-key",
    AI_BASE_URL: "https://ai-gateway.vercel.sh/v1",
    GB_AI_FREE_OPENAI_VERIFIED: "1",
  };
  for (const provider of ["openai", null]) {
    const client = storage({
      ai_runtime_config: { data: { provider, model: provider ? "gpt-5.1" : null, revision: 1 }, error: null },
    });
    const runtime = await workspace.runtimeModel(client, env);
    assert.match(runtime.blocked, /Vercel AI Gateway is disabled/);
    assert.equal(runtime.active.configured, false);
  }
});
test("CopilotKit direct inference fails closed for the cloud worker, unverified providers, and Vercel Gateway", () => {
  const worker = model.getCopilotKitModelConfig({
    GB_AI_USE_WORKER: "1",
    GB_AI_FREE_OPENAI_VERIFIED: "1",
    OPENAI_API_KEY: "test-key",
  });
  assert.equal(worker.configured, false);
  assert.match(worker.error, /shared cloud worker/);

  const unverified = model.getCopilotKitModelConfig({ OPENAI_API_KEY: "test-key" });
  assert.equal(unverified.configured, false);
  assert.match(unverified.error, /zero-cost/);

  const gateway = model.getCopilotKitModelConfig({
    GB_AI_FREE_OPENAI_VERIFIED: "1",
    OPENAI_API_KEY: "vck_test-not-a-real-key",
    AI_BASE_URL: "https://ai-gateway.vercel.sh/v1",
  });
  assert.equal(gateway.configured, false);
  assert.match(gateway.error, /Gateway requests are disabled/);

  const directOpenAI = model.getCopilotKitModelConfig({
    GB_AI_FREE_OPENAI_VERIFIED: "1",
    OPENAI_API_KEY: "test-key",
  });
  assert.equal(directOpenAI.configured, false);
  assert.match(directOpenAI.error, /zero-cost/);

  const verified = model.getCopilotKitModelConfig({
    GB_AI_FREE_OPENAI_VERIFIED: "1",
    OPENAI_API_KEY: "test-key",
    AI_BASE_URL: "https://free-provider.example.test/v1",
  });
  assert.equal(verified.configured, false);
  assert.match(verified.error, /zero-cost/);
});
test("production guard blocks unverified providers and unapproved Cloudflare models", async () => {
  const previousFetch = globalThis.fetch;
  let outboundRequests = 0;
  let cloudflareCalls = 0;
  globalThis.fetch = async () => {
    outboundRequests += 1;
    throw new Error("Inference/network request must not be sent.");
  };
  const providers = [
    { AI_PROVIDER: "openai", OPENAI_API_KEY: "test-key", GB_AI_FREE_OPENAI_VERIFIED: "1" },
    { AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key", GB_AI_FREE_OPENROUTER_VERIFIED: "1" },
    { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-key", GB_AI_FREE_ANTHROPIC_VERIFIED: "1" },
    {
      AI_PROVIDER: "cloudflare",
      AI_MODEL: "@cf/zai-org/glm-5.3",
      AI: { run: async () => { cloudflareCalls += 1; return { response: "must not run" }; } },
      GB_AI_FREE_CLOUDFLARE_VERIFIED: "1",
    },
  ];
  try {
    for (const provider of providers) {
      const env = { NODE_ENV: "production", ...provider };
      const config = model.getModelConfig(env);
      if (provider.AI_PROVIDER === "cloudflare") {
        // Disallowed model should still be blocked
        assert.equal(config.configured, false);
        assert.match(config.missing.join(" "), /not approved for the verified zero-cost plan/);
      } else {
        // Unverified providers should be blocked
        assert.equal(config.configured, false);
        assert.match(config.missing.join(" "), /independently verified, enforceable zero-cost billing/);
      }
      await assert.rejects(
        model.createModelClient(env).chat([{ role: "user", content: "safe test" }], []),
        /not configured/,
      );
    }
    const cfEnv = {
      NODE_ENV: "production",
      AI_PROVIDER: "cloudflare",
      AI: { run: async () => { cloudflareCalls += 1; return { response: "ok" }; } },
      GB_AI_FREE_CLOUDFLARE_VERIFIED: "1",
    };
    const cfConfig = model.getModelConfig(cfEnv);
    assert.equal(cfConfig.configured, true);
    assert.equal((await model.createModelClient(cfEnv).chat([{ role: "user", content: "safe test" }], [])).text, "ok");
    assert.equal(outboundRequests, 0);
    assert.equal(cloudflareCalls, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Cloudflare Free plan verification is limited to the approved model", () => {
  const provider = { run: async () => ({ response: "mock only" }) };
  const config = model.getModelConfig({
    NODE_ENV: "production", AI_PROVIDER: "cloudflare", AI: provider,
  });
  assert.equal(model.isZeroCostProviderVerified("cloudflare"), true);
  assert.equal(model.isZeroCostProviderVerified("openai"), false);
  assert.equal(config.configured, true);
  assert.equal(config.model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  const paidModel = model.getModelConfig({
    NODE_ENV: "production", AI_PROVIDER: "cloudflare", AI_MODEL: "@cf/zai-org/glm-5.3", AI: provider,
  });
  assert.equal(paidModel.configured, false);
  assert.match(paidModel.missing.join(" "), /not approved for the verified zero-cost plan/);
});
test("task status surfaces missing service configuration and actual query failures", async () => {
  const unavailable = /Task status is unavailable/;
  assert.match((await workspace.workspaceStatus(null)).error, unavailable);
  assert.match((await workspace.workspaceStatus(storage({
    ai_dev_tasks: { data: null, error: { code: "42501" } },
    ai_scheduled_tasks: { data: [], error: null },
  }))).error, unavailable);
  const tasks = [{ task_id: "verified-task", status: "done", version: 3 }];
  const scheduled = [{ name: "References", status: "active" }];
  assert.deepEqual(await workspace.workspaceStatus(storage({
    ai_dev_tasks: { data: tasks, error: null },
    ai_scheduled_tasks: { data: scheduled, error: null },
  })), { tasks, scheduled });
});
test("Discord staff can send only to the configured guild without mention parsing", async () => {
  const calls = [];
  let guild = "1508229536058183791";
  const { integrationTools } = load("lib/aiTools/adapters/integrations.ts", {
    "../../discord": { DISCORD_GUILD_ID: guild },
    "./http": {
      envStr: (env, name) => env[name] ?? null,
      fetchJson: async (_ctx, url, init) => {
        calls.push({ url, init });
        return { id: url.split("/").pop(), guild_id: guild, type: 0 };
      },
    },
  });

  const tools = integrationTools();
  const send = tools.find((tool) => tool.name === "discord_send_message");
  assert.equal(send.permission, "staff_access");
  assert.equal(send.approval, "none");
  const ctx = { env: { DISCORD_BOT_TOKEN: "private-test-token" } };
  const args = { channel_id: "1508229536058183792", content: "@everyone An approved update" };
  guild = "another-server";
  await assert.rejects(send.handler(ctx, args), /configured GameBattles server/);
  assert.equal(calls.length, 1);
  guild = "1508229536058183791";
  await send.handler(ctx, args);
  assert.equal(calls.at(-1).init.method, "POST");
  assert.deepEqual(JSON.parse(calls.at(-1).init.body).allowed_mentions, { parse: [] });
  await assert.rejects(send.handler(ctx, { ...args, channel_id: "../other-server" }), /valid channel/);
  await tools.find((tool) => tool.name === "discord_guild_info").handler(ctx);
  assert.ok(calls.at(-1).url.endsWith(`/guilds/${guild}`));
});

test("Discord Gateway reconnect uses the fixed endpoint and server-side secret", async () => {
  const calls = [];
  const { integrationTools } = load("lib/aiTools/adapters/integrations.ts", {
    "../../discord": { DISCORD_GUILD_ID: "1508229536058183791" },
    "./http": {
      envStr: (env, name) => env[name] ?? null,
      fetchJson: async (_ctx, url, init) => {
        calls.push({ url, init });
        return { kicked: true };
      },
    },
  });
  const reconnect = integrationTools().find((tool) => tool.name === "discord_gateway_reconnect");
  assert.equal(reconnect.permission, "staff_access");
  assert.equal(reconnect.approval, "none");
  const result = await reconnect.handler({
    env: { GATEWAY_INTERNAL_SECRET: "server-only-secret" },
  }, {});
  assert.deepEqual(result, { kicked: true });
  assert.equal(calls[0].url, "https://gbarena-discord-gateway.kyle-mccutcheon58.workers.dev/kick");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-gb-gateway-secret"], "server-only-secret");
  await assert.rejects(reconnect.handler({ env: {} }, {}), /not configured/);
});

test("Discord staff can create categories, organize same-guild channels and publish embeds", async () => {
  const guild = "1508229536058183791";
  const channelId = "1508229536058183792";
  const categoryId = "1508229536058183793";
  const calls = [];
  const { integrationTools } = load("lib/aiTools/adapters/integrations.ts", {
    "../../discord": { DISCORD_GUILD_ID: guild },
    "./http": {
      envStr: (env, name) => env[name] ?? null,
      fetchJson: async (_ctx, url, init = {}) => {
        calls.push({ url, init });
        if (url.endsWith(`/channels/${channelId}`)) return { id: channelId, guild_id: guild, type: 5 };
        if (url.endsWith(`/channels/${categoryId}`)) return { id: categoryId, guild_id: guild, type: 4 };
        if (url.endsWith("/messages")) return { id: "1508229536058183794" };
        return { id: categoryId, guild_id: guild, type: 4 };
      },
    },
  });
  const tools = integrationTools();
  const ctx = { env: { DISCORD_BOT_TOKEN: "private-test-token" } };
  const byName = (name) => tools.find((tool) => tool.name === name);

  for (const name of ["discord_create_category", "discord_move_channel", "discord_publish_announcement"]) {
    assert.equal(byName(name).permission, "staff_access");
    assert.equal(byName(name).approval, "none");
  }

  await byName("discord_create_category").handler(ctx, { name: "Battlefield 6" });
  assert.equal(calls.at(-1).init.method, "POST");
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { name: "Battlefield 6", type: 4 });

  await byName("discord_move_channel").handler(ctx, { channel_id: channelId, category_id: categoryId });
  assert.equal(calls.at(-1).init.method, "PATCH");
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { parent_id: categoryId });

  await byName("discord_publish_announcement").handler(ctx, {
    channel_id: channelId, title: "Welcome", content: "@everyone Welcome to GameBattles.",
  });
  const announcement = calls.at(-1);
  assert.equal(announcement.init.method, "POST");
  assert.deepEqual(JSON.parse(announcement.init.body), {
    embeds: [{ title: "Welcome", description: "@everyone Welcome to GameBattles." }],
    allowed_mentions: { parse: [] },
  });
});

test("Discord staff can publish tagged forum posts through the forum API", async () => {
  const guild = "1508229536058183791";
  const channelId = "1508229536058183792";
  const tagId = "1508229536058183793";
  const calls = [];
  let channelType = 15;
  const { integrationTools } = load("lib/aiTools/adapters/integrations.ts", {
    "../../discord": { DISCORD_GUILD_ID: guild },
    "./http": {
      envStr: (env, name) => env[name] ?? null,
      fetchJson: async (_ctx, url, init = {}) => {
        calls.push({ url, init });
        if (url.endsWith(`/channels/${channelId}`)) {
          return {
            id: channelId,
            guild_id: guild,
            type: channelType,
            flags: 1 << 4,
            available_tags: [{ id: tagId }],
          };
        }
        if (url.endsWith(`/channels/${channelId}/threads`)) {
          return { id: "1508229536058183794", name: "Battlefield 6 Update" };
        }
        throw new Error(`Unexpected request: ${url}`);
      },
    },
  });
  const tool = integrationTools().find((item) => item.name === "discord_create_forum_post");
  assert.equal(tool.permission, "staff_access");
  assert.equal(tool.approval, "none");
  const ctx = { env: { DISCORD_BOT_TOKEN: "private-test-token" } };
  const input = {
    channel_id: channelId,
    title: "Battlefield 6 Update",
    content: "@everyone Patch notes",
    tag_ids: [tagId],
  };

  await assert.rejects(
    tool.handler(ctx, { ...input, tag_ids: [] }),
    /forum requires a tag/,
  );
  await assert.rejects(
    tool.handler(ctx, { ...input, tag_ids: ["1508229536058183799"] }),
    /must belong to this forum channel/,
  );
  await assert.rejects(
    tool.handler(ctx, { ...input, tag_ids: [tagId, tagId] }),
    /up to five unique/,
  );
  channelType = 0;
  await assert.rejects(
    tool.handler(ctx, input),
    /restricted to forum channels/,
  );
  channelType = 15;
  const post = await tool.handler(ctx, input);

  assert.equal(post.id, "1508229536058183794");
  const createRequest = calls.find(({ url, init }) =>
    url.endsWith(`/channels/${channelId}/threads`) && init.method === "POST");
  assert.ok(createRequest);
  assert.deepEqual(JSON.parse(createRequest.init.body), {
    name: "Battlefield 6 Update",
    message: {
      embeds: [{ title: "Battlefield 6 Update", description: "@everyone Patch notes" }],
      allowed_mentions: { parse: [] },
    },
    applied_tags: [tagId],
  });
});

test("Discord channel moves and history reads reject channels outside the configured guild", async () => {
  const guild = "1508229536058183791";
  const channelId = "1508229536058183792";
  const categoryId = "1508229536058183793";
  const calls = [];
  let outsideCategory = false;
  let outsideGuild = true;
  const { integrationTools } = load("lib/aiTools/adapters/integrations.ts", {
    "../../discord": { DISCORD_GUILD_ID: guild },
    "./http": {
      envStr: (env, name) => env[name] ?? null,
      fetchJson: async (_ctx, url, init = {}) => {
        calls.push({ url, init });
        if (url.includes(`/channels/${channelId}/messages?limit=`)) {
          return [{ id: "1508229536058183794", author: { id: "1508229536058183795", username: "Player" },
            content: "Question", timestamp: "2026-12-10T12:00:00Z" }];
        }
        if (url.endsWith(`/channels/${channelId}`)) {
          return { id: channelId, guild_id: outsideGuild ? "1508229536058183799" : guild, type: 0 };
        }
        return {
          id: categoryId,
          guild_id: outsideCategory ? "1508229536058183799" : guild,
          type: 4,
        };
      },
    },
  });
  const tools = integrationTools();
  const ctx = { env: { DISCORD_BOT_TOKEN: "private-test-token" } };
  await assert.rejects(
    tools.find((tool) => tool.name === "discord_move_channel").handler(ctx, {
      channel_id: channelId, category_id: categoryId,
    }),
    /configured GameBattles server/,
  );
  await assert.rejects(
    tools.find((tool) => tool.name === "discord_read_channel_messages").handler(ctx, { channel_id: channelId }),
    /configured GameBattles server/,
  );
  assert.equal(calls.some(({ init }) => init.method === "PATCH"), false);
  assert.equal(calls.some(({ url }) => url.endsWith("/messages?limit=25")), false);

  outsideGuild = false;
  outsideCategory = true;
  await assert.rejects(
    tools.find((tool) => tool.name === "discord_move_channel").handler(ctx, {
      channel_id: channelId, category_id: categoryId,
    }),
    /destination must be a category/,
  );
  assert.equal(calls.some(({ init }) => init.method === "PATCH"), false);

  outsideCategory = false;
  const history = await tools.find((tool) => tool.name === "discord_read_channel_messages")
    .handler(ctx, { channel_id: channelId, limit: 10 });
  assert.deepEqual(history, [{
    id: "1508229536058183794",
    author: "Player",
    content: "Question",
    timestamp: "2026-12-10T12:00:00Z",
  }]);
  assert.ok(calls.some(({ url }) => url.endsWith("/messages?limit=10")));
});

test("scheduler never reports success after failed metadata or rejected completion", async () => {
  for (const metadataError of [true, false]) {
    let fetches = 0;
    const completions = [];
    const { schedulerTools } = load("lib/aiTools/adapters/scheduler.ts", {
      "./http": { fetchPublicText: async () => { fetches++; return { url: "https://example.test", status: 200, body: "Document" }; } },
      "./web": {}, "../../ai/projectIndex": {},
      "./battlefieldNews": { createBattlefieldNewsDraft: async () => ({ status: "draft" }) },
      "../../ai/schedulerTime": { nextRunAt: () => "2026-12-03T00:00:00Z" },
    });
    const ctx = {
      signal: new AbortController().signal,
      admin: {
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => metadataError
          ? { data: null, error: {} }
          : { data: { status: "active", schedule: "daily", timezone: "UTC" }, error: null } }) }) }),
        rpc: async (name, args) => {
          if (name === "gb_ai_scheduler_claim_due") return { data: [{ run_id: "one", task_id: "task", action: "web_fetch", payload: { url: "https://example.test" } }], error: null };
          completions.push(args.p_status);
          return { error: metadataError ? null : { message: "Run was already completed" } };
        },
      },
    };
    const run = schedulerTools().find((tool) => tool.name === "scheduler_run_due");
    if (metadataError) {
      const result = await run.handler(ctx, {});
      assert.equal(result.results[0].ok, false);
      assert.equal(fetches, 0);
      assert.deepEqual(completions, ["failed"]);
    } else {
      await assert.rejects(run.handler(ctx, {}), /completion was rejected/);
      assert.equal(fetches, 1);
      assert.deepEqual(completions, ["done"]);
    }
  }
});

test("the dedicated Battlefield weekly task cannot be duplicated through scheduler creation", async () => {
  const { schedulerTools } = load("lib/aiTools/adapters/scheduler.ts", {
    "./http": {},
    "./web": {},
    "../../ai/projectIndex": {},
    "../../ai/schedulerTime": { nextRunAt: () => "2026-12-03T00:00:00Z", validateTimezone: (value) => value },
    "./battlefieldNews": { createBattlefieldNewsDraft: async () => ({ status: "draft" }) },
  });
  const create = schedulerTools().find((tool) => tool.name === "scheduler_create");
  await assert.rejects(
    create.handler({ admin: { from: () => { throw new Error("No database writes expected."); } } }, {
      name: "Duplicate Battlefield update",
      schedule: "weekly",
      action: "battlefield_weekly_news_draft",
    }),
    /Unsupported action/,
  );
});
