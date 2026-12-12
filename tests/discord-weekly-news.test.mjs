import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const GUILD_ID = "1508229536058183791";
const CHANNEL_ID = "1508548224288423958";
const DRAFT_ID = "d04c0f55-f256-4b61-9134-537c81bbef2d";
const MESSAGE_ID = "1508547942187798529";
const draft = {
  id: DRAFT_ID,
  game: "battlefield-6",
  week_start: "2026-12-07",
  status: "draft",
  title: "Battlefield Weekly Intel",
  summary: "Official weekly update summary.",
  announcement_text: "Official update summary.\n- Stability improvements",
  source_urls: [{ title: "Official patch notes", url: "https://www.ea.com/games/battlefield/battlefield-6/news" }],
  slide_svg: `<svg xmlns="http://www.w3.org/2000/svg">${"x".repeat(160)}</svg>`,
  published_message_id: null,
  published_at: null,
};

const source = readFileSync(
  new URL("../lib/aiTools/adapters/discord-news.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
}).outputText;

function loadTools({ postStatus = 200, channelGuild = GUILD_ID } = {}) {
  const requests = [];
  const rpcCalls = [];
  const channelResponse = {
    id: CHANNEL_ID,
    guild_id: channelGuild,
    type: 0,
  };
  const dependencies = {
    "./integrations": {
      discordConnection: () => ({
        guild: GUILD_ID,
        headers: { Authorization: "Bot test-token", "Content-Type": "application/json" },
      }),
      isGuildChannel: (value, guild, types) =>
        value?.guild_id === guild && /^\d{17,20}$/.test(value.id) && types.includes(value.type),
      isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    },
    "./http": {
      fetchJson: async (_ctx, url, init) => {
        requests.push({ kind: "channel", url, init });
        return channelResponse;
      },
    },
  };
  const moduleObject = { exports: {} };
  new Function("require", "exports", "module", compiled)(
    (name) => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    moduleObject.exports,
    moduleObject,
  );
  const admin = {
    from(table) {
      assert.equal(table, "ai_weekly_news_drafts");
      const query = {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: draft, error: null }),
      };
      return query;
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      if (name === "gb_ai_news_draft_claim_publish") return { data: [{ id: DRAFT_ID }], error: null };
      return { data: null, error: null };
    },
  };
  const tools = moduleObject.exports.discordNewsTools();
  const publishTool = tools.find((tool) => tool.name === "discord_publish_weekly_news_draft");
  assert.ok(publishTool);
  const ctx = { admin, env: {}, identity: { userId: "founder-id" }, signal: new AbortController().signal };

  async function withPostFetch(run) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      requests.push({ kind: "post", url: String(url), init });
      return new Response(
        postStatus >= 200 && postStatus < 300 ? JSON.stringify({ id: MESSAGE_ID }) : "{}",
        { status: postStatus },
      );
    };
    try {
      return await run();
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  return { tools, publishTool, ctx, requests, rpcCalls, withPostFetch };
}

test("weekly draft publishing is Founder-only and requires a separate confirmation", () => {
  const { tools } = loadTools();
  for (const name of ["discord_weekly_news_drafts", "discord_weekly_news_preview", "discord_publish_weekly_news_draft"]) {
    const tool = tools.find((item) => item.name === name);
    assert.equal(tool.permission, "founder");
  }
  const publish = tools.find((item) => item.name === "discord_publish_weekly_news_draft");
  assert.equal(publish.approval, "founder_confirm");
});

test("approved weekly draft posts its slide and records the Discord message ID", async () => {
  const state = loadTools();
  const result = await state.withPostFetch(() =>
    state.publishTool.handler(state.ctx, { draft_id: DRAFT_ID, channel_id: CHANNEL_ID }),
  );

  assert.deepEqual(result, {
    draftId: DRAFT_ID,
    status: "published",
    channelId: CHANNEL_ID,
    messageId: MESSAGE_ID,
  });
  const post = state.requests.find((request) => request.kind === "post");
  assert.equal(post.url, `https://discord.com/api/v10/channels/${CHANNEL_ID}/messages`);
  assert.equal(post.init.headers.Authorization, "Bot test-token");
  const form = post.init.body;
  const payload = JSON.parse(form.get("payload_json"));
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.match(payload.embeds[0].image.url, /^attachment:\/\/battlefield-6-weekly-/);
  assert.equal(await form.get("files[0]").text(), draft.slide_svg);
  assert.deepEqual(state.rpcCalls.map(({ name }) => name), [
    "gb_ai_news_draft_claim_publish",
    "gb_ai_news_draft_mark_published",
  ]);
  assert.equal(state.rpcCalls[1].args.p_message_id, MESSAGE_ID);
});

test("a rejected Discord request releases the draft claim for a permission fix and retry", async () => {
  const state = loadTools({ postStatus: 403 });
  await assert.rejects(
    state.withPostFetch(() =>
      state.publishTool.handler(state.ctx, { draft_id: DRAFT_ID, channel_id: CHANNEL_ID }),
    ),
    /HTTP 403.*available to retry/,
  );
  assert.deepEqual(state.rpcCalls.map(({ name }) => name), [
    "gb_ai_news_draft_claim_publish",
    "gb_ai_news_draft_release_publish",
  ]);
});

test("publishing refuses channels outside the configured GameBattles server", async () => {
  const state = loadTools({ channelGuild: "1508229536058183790" });
  await assert.rejects(
    state.withPostFetch(() =>
      state.publishTool.handler(state.ctx, { draft_id: DRAFT_ID, channel_id: CHANNEL_ID }),
    ),
    /only be published to a text or announcement channel in the GameBattles server/,
  );
  assert.deepEqual(state.rpcCalls, []);
  assert.equal(state.requests.some((request) => request.kind === "post"), false);
});
