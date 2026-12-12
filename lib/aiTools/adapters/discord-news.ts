import type { ToolContext, ToolDefinition } from "../types";
import { discordConnection, isGuildChannel, isRecord } from "./integrations";
import { fetchJson } from "./http";

type NewsDraft = {
  id: string;
  game: string;
  week_start: string;
  status: string;
  title: string;
  summary: string;
  announcement_text: string;
  source_urls: unknown;
  slide_svg: string;
  published_message_id: string | null;
  published_at: string | null;
};

function requireAdmin(ctx: ToolContext) {
  if (!ctx.admin) throw new Error("Weekly news draft storage is unavailable.");
  return ctx.admin;
}

function parseDraft(value: unknown): NewsDraft {
  if (!isRecord(value) ||
      typeof value.id !== "string" ||
      value.game !== "battlefield-6" ||
      typeof value.week_start !== "string" ||
      typeof value.status !== "string" ||
      typeof value.title !== "string" ||
      typeof value.summary !== "string" ||
      typeof value.announcement_text !== "string" ||
      typeof value.slide_svg !== "string") {
    throw new Error("The Battlefield draft has invalid stored data.");
  }
  return {
    id: value.id,
    game: value.game,
    week_start: value.week_start,
    status: value.status,
    title: value.title,
    summary: value.summary,
    announcement_text: value.announcement_text,
    source_urls: value.source_urls,
    slide_svg: value.slide_svg,
    published_message_id: typeof value.published_message_id === "string" ? value.published_message_id : null,
    published_at: typeof value.published_at === "string" ? value.published_at : null,
  };
}

function assertSafeSlide(svg: string): void {
  if (svg.length < 100 || svg.length > 12000 ||
      !svg.startsWith("<svg ") ||
      /<script\b|<foreignObject\b|\bon\w+\s*=|\b(?:href|src)\s*=/i.test(svg)) {
    throw new Error("The saved Battlefield slide failed its safety checks.");
  }
}

async function loadDraft(ctx: ToolContext, id: string): Promise<NewsDraft> {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw new Error("A valid weekly news draft ID is required.");
  }
  const { data, error } = await requireAdmin(ctx).from("ai_weekly_news_drafts")
    .select("id, game, week_start, status, title, summary, announcement_text, source_urls, slide_svg, published_message_id, published_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("The weekly news draft could not be loaded.");
  if (!data) throw new Error("Weekly news draft not found.");
  return parseDraft(data);
}

async function publishDraft(ctx: ToolContext, draftId: string, channelId: string) {
  const admin = requireAdmin(ctx);
  const { guild, headers } = discordConnection(ctx);
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("A valid Discord channel ID is required.");
  const channelUrl = `https://discord.com/api/v10/channels/${channelId}`;
  const channel = await fetchJson(ctx, channelUrl, { headers }, { allowHosts: ["discord.com"] });
  if (!isGuildChannel(channel, guild, [0, 5])) {
    throw new Error("Weekly Battlefield updates can only be published to a text or announcement channel in the GameBattles server.");
  }

  const draft = await loadDraft(ctx, draftId);
  if (draft.status !== "draft") {
    throw new Error(`This draft is ${draft.status} and cannot be published again.`);
  }
  assertSafeSlide(draft.slide_svg);
  const claim = await admin.rpc("gb_ai_news_draft_claim_publish", {
    p_draft: draft.id,
    p_actor: ctx.identity.userId,
  });
  if (claim.error) throw new Error("Founder publication approval could not be verified.");
  const claimed = Array.isArray(claim.data) ? claim.data[0] : claim.data;
  if (!claimed) throw new Error("This draft was already claimed for publication.");

  const filename = `battlefield-6-weekly-${draft.week_start}.svg`;
  const form = new FormData();
  form.set("payload_json", JSON.stringify({
    embeds: [{
      title: draft.title,
      description: draft.announcement_text,
      image: { url: `attachment://${filename}` },
      footer: { text: "GAMEBATTLES | BATTLEFIELD 6 WEEKLY INTEL" },
    }],
    attachments: [{ id: 0, filename, description: draft.summary.slice(0, 1000) }],
    allowed_mentions: { parse: [] },
  }));
  form.set("files[0]", new Blob([draft.slide_svg], { type: "image/svg+xml" }), filename);

  let response: Response;
  try {
    response = await fetch(`${channelUrl}/messages`, {
      method: "POST",
      headers: { Authorization: headers.Authorization },
      body: form,
      redirect: "error",
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(15000)]),
    });
  } catch {
    throw new Error("Discord publication could not be confirmed. The draft remains locked to prevent duplicate posting; verify the channel before retrying.");
  }
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      const released = await admin.rpc("gb_ai_news_draft_release_publish", { p_draft: draft.id });
      if (released.error) {
        throw new Error(`Discord rejected the approved news draft (HTTP ${response.status}), and its publication lock could not be released. The draft remains locked.`);
      }
      throw new Error(`Discord rejected the approved news draft (HTTP ${response.status}). The draft is available to retry after resolving the channel or permission issue.`);
    }
    throw new Error(`Discord returned HTTP ${response.status} with an ambiguous publication outcome. The draft remains locked to prevent duplicate posting.`);
  }
  let posted: unknown;
  try {
    posted = await response.json();
  } catch {
    throw new Error("Discord accepted the request but returned no verifiable message ID. The draft remains locked to prevent duplicate posting.");
  }
  if (!isRecord(posted) || typeof posted.id !== "string" || !/^\d{17,20}$/.test(posted.id)) {
    throw new Error("Discord accepted the request but returned an invalid message ID. The draft remains locked to prevent duplicate posting.");
  }
  const completed = await admin.rpc("gb_ai_news_draft_mark_published", {
    p_draft: draft.id,
    p_message_id: posted.id,
  });
  if (completed.error) {
    throw new Error(`The announcement was delivered as Discord message ${posted.id}, but its draft status could not be saved. Do not retry; reconcile the saved draft first.`);
  }
  return {
    draftId: draft.id,
    status: "published",
    channelId,
    messageId: posted.id,
  };
}

export function discordNewsTools(): ToolDefinition[] {
  return [
    {
      name: "discord_weekly_news_drafts",
      description: "List Battlefield 6 weekly update drafts for Founder review. Drafts are not published automatically.",
      risk: "read",
      approval: "none",
      permission: "founder",
      args: { optional: ["limit"], types: { limit: "number" } },
      handler: async (ctx, args) => {
        const limit = Math.min(20, Math.max(1, Math.floor(Number(args.limit) || 10)));
        const { data, error } = await requireAdmin(ctx).from("ai_weekly_news_drafts")
          .select("id, week_start, status, title, summary, announcement_text, source_urls, published_message_id, published_at, created_at")
          .order("week_start", { ascending: false })
          .limit(limit);
        if (error) throw new Error("Weekly Battlefield news drafts could not be listed.");
        return { drafts: data ?? [] };
      },
    },
    {
      name: "discord_weekly_news_preview",
      description: "Load one Battlefield 6 weekly draft, including its announcement copy, official sources and slide SVG, for Founder review.",
      risk: "read",
      approval: "none",
      permission: "founder",
      args: { required: ["draft_id"], types: { draft_id: "string" } },
      handler: async (ctx, args) => {
        const draft = await loadDraft(ctx, String(args.draft_id));
        assertSafeSlide(draft.slide_svg);
        return draft;
      },
    },
    {
      name: "discord_publish_weekly_news_draft",
      description: "Publish one Founder-reviewed Battlefield 6 draft as an embed with its GameBattles slide. Requires a separate Founder confirmation and prevents duplicate publication.",
      risk: "write",
      approval: "founder_confirm",
      permission: "founder",
      args: {
        required: ["draft_id", "channel_id"],
        types: { draft_id: "string", channel_id: "string" },
      },
      handler: async (ctx, args) => publishDraft(ctx, String(args.draft_id), String(args.channel_id)),
    },
  ];
}
