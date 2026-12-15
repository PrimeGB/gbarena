import {
  backoffMs, CLOSE_DISALLOWED_INTENTS, CLOSE_TOKEN_INVALID,
  computeIntents, decideMessage, type GatewayMessageEvent,
} from "./logic";

/*
  GB-AI Discord Gateway worker.

  A single Durable Object maintains the outbound Discord Gateway WebSocket,
  heartbeats, resumes sessions after disconnects/deploys, and forwards
  authorized mentions/DMs to the main gbarena Worker's internal
  /api/discord/gateway endpoint, which runs the shared GB-AI brain. Slash
  commands keep working through the existing Interactions endpoint on the main
  worker — this worker adds passive message intake only. Message content is
  never logged.
*/

type Storage = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  setAlarm(scheduledTime: number): Promise<void>;
};

type DOState = {
  storage: Storage;
};

type Stub = { fetch(request: Request): Promise<Response> };
type Namespace = { idFromName(name: string): unknown; get(id: unknown): Stub };

type Env = {
  GATEWAY: Namespace;
  DISCORD_BOT_TOKEN?: string;
  GATEWAY_INTERNAL_SECRET?: string;
  MAIN_WORKER_URL?: string;
  DISCORD_GUILD_ID?: string;
};

const DEFAULT_GUILD_ID = "1508229536058183791";
// Only this channel may receive bot-created attribution invites (#redsec-text).
const ALLOWED_INVITE_CHANNEL_ID = "1560282278205329528";
const DEFAULT_MAIN_WORKER_URL = "https://gbarena.kyle-mccutcheon58.workers.dev";
const BARE_MENTION_REPLY = "Hi! Ask me a question about GameBattles — ladders, teams, matches, tournaments or your account — and I'll do my best to help. Staff with a linked account can also ask me to check live site data.";
const BRAIN_FAILURE_REPLY = "GB-AI could not generate an answer right now. Please try again in a moment.";

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ evt: event, ...fields }));
}

function secretMatches(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export class DiscordGateway {
  private state: DOState;
  private env: Env;
  private socket: WebSocket | null = null;

  constructor(state: DOState, env: Env) {
    this.state = state;
    this.env = env;
  }

  private guildId(): string {
    const v = this.env.DISCORD_GUILD_ID;
    return v && /^\d{17,20}$/.test(v) ? v : DEFAULT_GUILD_ID;
  }

  private token(): string | null {
    const raw = this.env.DISCORD_BOT_TOKEN?.trim();
    if (!raw || !/^[A-Za-z0-9._-]+$/.test(raw)) return null;
    return raw;
  }

  private async scheduleIn(ms: number): Promise<void> {
    await this.state.storage.setAlarm(Date.now() + Math.max(250, ms));
  }

  private async scheduleReconnect(): Promise<void> {
    const failures = (await this.state.storage.get<number>("failures")) ?? 0;
    await this.scheduleIn(backoffMs(failures));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      await this.ensureConnected();
      const storage = this.state.storage;
      return Response.json({
        configured: Boolean(this.token()),
        secretConfigured: Boolean(this.env.GATEWAY_INTERNAL_SECRET),
        connected: this.socket?.readyState === WebSocket.OPEN,
        botReady: Boolean(await storage.get<string>("bot_user_id")),
        lastReadyAt: (await storage.get<number>("last_ready_at")) ?? null,
        lastHeartbeatAckAt: (await storage.get<number>("last_ack_at")) ?? null,
        reconnects: (await storage.get<number>("reconnects")) ?? 0,
        failures: (await storage.get<number>("failures")) ?? 0,
        contentIntent: (await storage.get<boolean>("content_intent")) ?? true,
        now: Date.now(),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/kick") {
      if (!secretMatches(request.headers.get("x-gb-gateway-secret"), this.env.GATEWAY_INTERNAL_SECRET)) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      await this.state.storage.put("content_intent", true);
      await this.state.storage.delete("session_id");
      await this.state.storage.delete("resume_url");
      await this.state.storage.delete("seq");
      if (this.socket) {
        try { this.socket.close(4000, "manual reconnect"); } catch { /* socket already closing */ }
      }
      await this.scheduleIn(500);
      return Response.json({ kicked: true });
    }
    if (url.pathname === "/create-invite" && request.method === "POST") {
      if (!secretMatches(request.headers.get("x-gb-gateway-secret"), this.env.GATEWAY_INTERNAL_SECRET)) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      let channelId = "";
      try {
        const body = await request.json() as { channelId?: unknown };
        if (typeof body.channelId === "string") channelId = body.channelId.trim();
      } catch { /* fall through to validation */ }
      if (channelId !== ALLOWED_INVITE_CHANNEL_ID) {
        return Response.json({ error: "channel_not_allowed" }, { status: 403 });
      }
      const invite = await this.restJson(`/channels/${channelId}/invites`, {
        method: "POST",
        body: JSON.stringify({ max_age: 0, max_uses: 0, unique: true, temporary: false }),
      });
      const code = invite && typeof invite.code === "string" ? invite.code : null;
      if (!code) {
        return Response.json({ error: "invite_creation_failed" }, { status: 502 });
      }
      log("gateway_invite_created", { channelId });
      return Response.json({
        code,
        url: `https://discord.gg/${code}`,
        expires_at: typeof invite.expires_at === "string" ? invite.expires_at : null,
        max_age: 0,
        max_uses: 0,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response("Not found.", { status: 404 });
  }

  private async ensureConnected(): Promise<void> {
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) {
      this.socket = null;
      await this.scheduleIn(250);
    }
  }

  async alarm(): Promise<void> {
    const storage = this.state.storage;
    const socket = this.socket;
    const now = Date.now();
    const interval = (await storage.get<number>("heartbeat_ms")) ?? 41_250;
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      this.socket = null;
      await this.connect().catch((error: unknown) => {
        log("gateway_connect_failed", { error: error instanceof Error ? error.message : "unknown" });
      });
      await this.scheduleIn(Math.min(interval * 0.8, 5_000));
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) {
      const connectedAt = (await storage.get<number>("connected_at")) ?? now;
      if (now - connectedAt > 15_000) {
        log("gateway_hello_timeout");
        try { socket.close(4003, "no hello"); } catch { /* socket already closing */ }
      }
      await this.scheduleIn(1_000);
      return;
    }
    const lastAck = (await storage.get<number>("last_ack_at")) ?? 0;
    if (lastAck && now - lastAck > interval * 1.9) {
      log("gateway_heartbeat_stale", { silentMs: now - lastAck });
      try { socket.close(4002, "heartbeat stale"); } catch { /* socket already closing */ }
      await this.scheduleIn(1_000);
      return;
    }
    const seq = (await storage.get<number>("seq")) ?? null;
    try {
      socket.send(JSON.stringify({ op: 1, d: seq }));
    } catch {
      await this.scheduleIn(1_000);
      return;
    }
    await this.scheduleIn(interval * 0.8 + Math.random() * 1_000);
  }

  private async connect(): Promise<void> {
    const token = this.token();
    if (!token) {
      log("gateway_not_configured", { hint: "DISCORD_BOT_TOKEN missing or malformed" });
      await this.scheduleIn(60_000);
      return;
    }
    if (this.socket && this.socket.readyState !== WebSocket.CLOSED) return;
    const storage = this.state.storage;
    const sessionId = await storage.get<string>("session_id");
    let baseUrl = sessionId ? await storage.get<string>("resume_url") : undefined;
    if (!baseUrl) {
      const res = await fetch("https://discord.com/api/v10/gateway/bot", {
        headers: { Authorization: `Bot ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 401) {
        log("gateway_token_rejected", { status: 401 });
        await this.scheduleIn(300_000);
        return;
      }
      if (!res.ok) {
        log("gateway_lookup_failed", { status: res.status });
        await this.scheduleReconnect();
        return;
      }
      const body = await res.json() as { url?: string };
      if (!body.url) {
        log("gateway_lookup_failed", { status: res.status, detail: "no url" });
        await this.scheduleReconnect();
        return;
      }
      baseUrl = body.url;
    }
    const ws = new WebSocket(`${baseUrl}${baseUrl.includes("?") ? "&" : "?"}v=10&encoding=json`);
    ws.binaryType = "arraybuffer";
    this.socket = ws;
    await storage.put("connected_at", Date.now());
    await storage.delete("last_ack_at");
    ws.addEventListener("open", () => {
      void storage.put("connected_at", Date.now()).then(() => {
        log("gateway_socket_open", { resuming: Boolean(sessionId) });
      });
    });
    ws.addEventListener("message", (event) => {
      const message = event.data;
      if (typeof message !== "string" && !(message instanceof ArrayBuffer)) return;
      void this.webSocketMessage(ws, message).catch((error: unknown) => {
        log("gateway_message_dispatch_failed", { error: error instanceof Error ? error.message : "unknown" });
      });
    });
    ws.addEventListener("close", (event) => {
      void this.webSocketClose(ws, event.code, event.reason, event.wasClean).catch((error: unknown) => {
        log("gateway_close_dispatch_failed", { error: error instanceof Error ? error.message : "unknown" });
      });
    });
    ws.addEventListener("error", () => this.webSocketError(ws, new Error("Discord Gateway WebSocket error.")));
  }

  private send(ws: WebSocket, payload: unknown): void {
    try { ws.send(JSON.stringify(payload)); } catch { /* socket closing */ }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    let frame: { op?: number; t?: string; s?: number | null; d?: unknown };
    try {
      frame = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message));
    } catch {
      return;
    }
    const storage = this.state.storage;
    if (typeof frame.s === "number") await storage.put("seq", frame.s);
    if (frame.op === 10) {
      const data = (frame.d ?? {}) as { heartbeat_interval?: number };
      const interval = typeof data.heartbeat_interval === "number" ? data.heartbeat_interval : 41_250;
      await storage.put("heartbeat_ms", interval);
      await storage.put("last_ack_at", Date.now());
      const token = this.token();
      if (!token) return;
      const sessionId = await storage.get<string>("session_id");
      const seq = (await storage.get<number>("seq")) ?? null;
      if (sessionId && seq !== null) {
        this.send(ws, { op: 6, d: { token, session_id: sessionId, seq } });
        log("gateway_resume_sent");
      } else {
        const withContent = (await storage.get<boolean>("content_intent")) ?? true;
        this.send(ws, {
          op: 2,
          d: {
            token,
            properties: { os: "cloudflare-workers", browser: "gbarena-discord-gateway", device: "gbarena-discord-gateway" },
            presence: {
              status: "online",
              since: null,
              activities: [{ name: "GameBattles.app", type: 3 }],
              afk: false,
            },
            intents: computeIntents(withContent),
          },
        });
        log("gateway_identify_sent", { contentIntent: withContent });
      }
      await this.scheduleIn(interval * 0.8);
      return;
    }
    if (frame.op === 11) {
      await storage.put("last_ack_at", Date.now());
      return;
    }
    if (frame.op === 7) {
      log("gateway_reconnect_requested");
      try { ws.close(4000, "server reconnect"); } catch { /* closing */ }
      return;
    }
    if (frame.op === 9) {
      const resumable = frame.d === true;
      log("gateway_invalid_session", { resumable });
      if (!resumable) {
        await storage.delete("session_id");
        await storage.delete("resume_url");
        await storage.delete("seq");
      }
      try { ws.close(resumable ? 4000 : 4001, "invalid session"); } catch { /* closing */ }
      return;
    }
    if (frame.op !== 0) return;
    const data = (frame.d ?? {}) as Record<string, unknown>;
    if (frame.t === "READY") {
      const user = (data.user ?? {}) as { id?: string };
      if (typeof data.session_id === "string") await storage.put("session_id", data.session_id);
      if (typeof data.resume_gateway_url === "string") await storage.put("resume_url", data.resume_gateway_url);
      if (typeof user.id === "string") await storage.put("bot_user_id", user.id);
      await storage.put("last_ready_at", Date.now());
      await storage.put("failures", 0);
      log("gateway_ready", { guilds: Array.isArray(data.guilds) ? data.guilds.length : null });
      return;
    }
    if (frame.t === "RESUMED") {
      await storage.put("failures", 0);
      log("gateway_resumed");
      return;
    }
    if (frame.t === "MESSAGE_CREATE") {
      void this.handleMessage(data as GatewayMessageEvent).catch((error: unknown) => {
        log("gateway_message_failed", { error: error instanceof Error ? error.message : "unknown" });
      });
    }
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    if (this.socket !== ws) return;
    this.socket = null;
    const storage = this.state.storage;
    const failures = ((await storage.get<number>("failures")) ?? 0) + 1;
    const reconnects = ((await storage.get<number>("reconnects")) ?? 0) + 1;
    await storage.put("failures", failures);
    await storage.put("reconnects", reconnects);
    log("gateway_socket_closed", { code, failures });
    if (code === CLOSE_TOKEN_INVALID) {
      log("gateway_token_invalid", { hint: "rotate DISCORD_BOT_TOKEN on this worker" });
      await this.scheduleIn(300_000);
      return;
    }
    if (code === CLOSE_DISALLOWED_INTENTS) {
      await storage.put("content_intent", false);
      await storage.delete("session_id");
      await storage.delete("resume_url");
      await storage.delete("seq");
      log("gateway_content_intent_disabled", { hint: "enable Message Content Intent in the Discord dev portal, or the bot continues mention-only" });
      await this.scheduleIn(1_000);
      return;
    }
    await this.scheduleIn(backoffMs(failures));
  }

  webSocketError(ws: WebSocket, error: unknown): void {
    log("gateway_socket_error", { error: error instanceof Error ? error.message : "unknown" });
  }

  private async rest(path: string, init: RequestInit): Promise<number> {
    const token = this.token();
    if (!token) return 0;
    const res = await fetch(`https://discord.com/api/v10${path}`, {
      ...init,
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    return res.status;
  }

  private async restJson(path: string, init: RequestInit): Promise<Record<string, unknown> | null> {
    const token = this.token();
    if (!token) return null;
    try {
      const res = await fetch(`https://discord.com/api/v10${path}`, {
        ...init,
        headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      return await res.json() as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private async postChannelMessage(channelId: string, content: string): Promise<void> {
    const status = await this.rest(`/channels/${channelId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } }),
    });
    log("gateway_reply_posted", { channelId, status });
  }

  private async handleMessage(event: GatewayMessageEvent): Promise<void> {
    const storage = this.state.storage;
    const botUserId = (await storage.get<string>("bot_user_id")) ?? null;
    const decision = decideMessage(event, { botUserId, guildId: this.guildId() });
    if (decision.type === "ignore") {
      if (decision.reason !== "not_mentioned" && decision.reason !== "bot_author") {
        log("gateway_message_ignored", { reason: decision.reason });
      }
      return;
    }
    log("gateway_message_accepted", {
      kind: decision.type,
      channelId: decision.channelId,
      contentLength: decision.type === "answer" ? decision.content.length : 0,
    });
    if (decision.type === "bare_mention") {
      await this.postChannelMessage(decision.channelId, BARE_MENTION_REPLY);
      return;
    }
    void this.rest(`/channels/${decision.channelId}/typing`, { method: "POST", body: "{}" }).catch(() => 0);
    const secret = this.env.GATEWAY_INTERNAL_SECRET;
    if (!secret) {
      log("gateway_secret_missing");
      await this.postChannelMessage(decision.channelId, BRAIN_FAILURE_REPLY);
      return;
    }
    const base = (this.env.MAIN_WORKER_URL ?? DEFAULT_MAIN_WORKER_URL).replace(/\/$/, "");
    let reply = BRAIN_FAILURE_REPLY;
    try {
      const res = await fetch(`${base}/api/discord/gateway`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gb-gateway-secret": secret },
        body: JSON.stringify({
          discord_user_id: decision.userId,
          channel_id: decision.channelId,
          guild_id: decision.guildId,
          content: decision.content,
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) {
        const body = await res.json() as { reply?: string };
        if (typeof body.reply === "string" && body.reply.trim()) reply = body.reply;
      } else {
        log("gateway_brain_http_failed", { status: res.status });
      }
    } catch (error) {
      log("gateway_brain_failed", { error: error instanceof Error ? error.message : "unknown" });
    }
    await this.postChannelMessage(decision.channelId, reply);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "") {
      return new Response("gbarena-discord-gateway: GB-AI Discord Gateway bridge. See /health.", {
        headers: { "Content-Type": "text/plain" },
      });
    }
    if (url.pathname === "/create-invite" && request.method === "POST") {
      if (!secretMatches(request.headers.get("x-gb-gateway-secret"), env.GATEWAY_INTERNAL_SECRET)) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      let channelId = "";
      try {
        const body = JSON.parse(await request.text()) as { channelId?: unknown };
        if (typeof body.channelId === "string") channelId = body.channelId.trim();
      } catch { /* fall through to validation */ }
      if (channelId !== ALLOWED_INVITE_CHANNEL_ID) {
        return Response.json({ error: "channel_not_allowed" }, { status: 403 });
      }
      const token = env.DISCORD_BOT_TOKEN?.trim();
      if (!token || !/^[A-Za-z0-9._-]+$/.test(token)) {
        return Response.json({ error: "invite_creation_failed" }, { status: 502 });
      }
      let code: string | null = null;
      let expiresAt: string | null = null;
      try {
        const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/invites`, {
          method: "POST",
          headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ max_age: 0, max_uses: 0, unique: true, temporary: false }),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) {
          const invite = await res.json() as { code?: unknown; expires_at?: unknown };
          if (typeof invite.code === "string") code = invite.code;
          if (typeof invite.expires_at === "string") expiresAt = invite.expires_at;
        }
      } catch { /* handled below */ }
      if (!code) {
        return Response.json({ error: "invite_creation_failed" }, { status: 502 });
      }
      log("gateway_invite_created", { channelId, via: "worker" });
      return Response.json({
        code,
        url: `https://discord.gg/${code}`,
        expires_at: expiresAt,
        max_age: 0,
        max_uses: 0,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/health" || url.pathname === "/kick") {
      const stub = env.GATEWAY.get(env.GATEWAY.idFromName("main"));
      const init: RequestInit = { method: request.method, headers: request.headers };
      if (request.method === "POST") init.body = await request.text();
      return stub.fetch(new Request(new URL(url.pathname, "https://gateway.internal"), init));
    }
    return new Response("Not found.", { status: 404 });
  },
};
