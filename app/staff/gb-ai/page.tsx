"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import { isRecord, parseGbAiContext, type GbAiContext, type GbAiMessage } from "@/lib/gbAi";
import "./gb-ai.css";

const shortcuts = [
  ["Site briefing", "Give me a concise briefing on the current site snapshot and what needs attention."],
  ["Plan the next step", "Help me prioritize the next steps for GameBattles using the current site snapshot."],
  ["Draft an update", "Draft a short plain-language community update. Ask me what has actually shipped before making claims."],
];

async function requestAi(method: "GET" | "POST", signal: AbortSignal, messages?: GbAiMessage[]) {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("Sign in again to use GB-AI.");
  const response = await fetch("/api/staff/gb-ai", {
    method,
    headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
    body: messages ? JSON.stringify({ messages }) : undefined,
    signal,
    cache: "no-store",
  });
  const payload: unknown = await response.json();
  if (!isRecord(payload)) throw new Error("GB-AI returned an invalid response.");
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "GB-AI is unavailable.");
  return payload;
}

export default function GbAiPage() {
  const { user, loading } = useUser();
  if (loading) return <main className="gai-page"><p role="status">Checking Founder access...</p></main>;
  if (!user) return <main className="gai-page gai-access"><h1>GB-AI</h1><p>Please sign in to access this Founder workspace.</p><Link href="/login?next=%2Fstaff%2Fgb-ai">Sign in</Link></main>;
  return <GbAiWorkspace key={user.id} identity={user.id} />;
}

function GbAiWorkspace({ identity }: { identity: string }) {
  const [access, setAccess] = useState<{ identity: string; error: string; allowed: boolean } | null>(null);
  const [context, setContext] = useState<GbAiContext | null>(null);
  const [messages, setMessages] = useState<GbAiMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);
  const end = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const allowed = access?.identity === identity && access.allowed;

  useEffect(() => {
    const controller = new AbortController();
    if (identity) {
      void (async () => {
        const [profile, portal] = await Promise.all([
          supabase.from("profiles").select("role").eq("id", identity).maybeSingle(),
          supabase.rpc("staff_has_portal_access"),
        ]);
        if (controller.signal.aborted) return;
        setAccess({
          identity,
          allowed: profile.data?.role === "owner" && portal.data === true,
          error: profile.error || portal.error ? "Founder access could not be checked. Please reload." : "",
        });
      })().catch(() => {
        if (!controller.signal.aborted) setAccess({ identity, allowed: false, error: "Founder access could not be checked. Please reload." });
      });
    }
    return () => { controller.abort(); pending.current?.abort(); };
  }, [identity]);

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    void requestAi("GET", controller.signal).then((payload) => {
      const snapshot = parseGbAiContext(payload.context);
      if (payload.connected !== true || !snapshot) throw new Error("The AI connection response is incomplete.");
      if (controller.signal.aborted) return;
      setConnected(true);
      setContext(snapshot);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "The AI connection could not be checked.");
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [allowed]);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy || !allowed) return;
    const controller = new AbortController();
    pending.current = controller;
    const conversation: GbAiMessage[] = [...messages.slice(-10), { role: "user", content: question }];
    setBusy(true);
    setError("");
    try {
      const payload = await requestAi("POST", controller.signal, conversation);
      const answer = payload.answer;
      if (typeof answer !== "string" || !answer.trim()) throw new Error("GB-AI returned no answer.");
      const snapshot = parseGbAiContext(payload.context);
      if (!snapshot) throw new Error("GB-AI returned an incomplete site snapshot.");
      if (controller.signal.aborted) return;
      setMessages((previous) => [...previous, { role: "user", content: question }, { role: "assistant", content: answer }]);
      setContext(snapshot);
      setConnected(true);
      setDraft("");
    } catch (reason: unknown) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "GB-AI could not respond.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (access?.identity !== identity) {
    return <main className="gai-page"><p role="status">Checking Founder access...</p></main>;
  }
  if (!allowed || access?.error) {
    return <main className="gai-page gai-access"><h1>GB-AI</h1><p role="alert">{access?.error || "This workspace is available only to Founders with staff access."}</p><Link href="/staff/dashboard">Back to staff area</Link></main>;
  }

  const state = busy ? "Thinking" : checking ? "Connecting" : connected ? "Ready to talk" : "Connection unavailable";
  return (
    <main className="gai-page">
      <div className="gai-shell">
        <header className="gai-header">
          <div><p className="gai-eyebrow">GAMEBATTLES / FOUNDER WORKSPACE</p><h1>GB-AI <span>Command Center</span></h1></div>
          <div className="gai-header-actions"><span className="gai-private">Founder only</span><Link href="/staff/dashboard">Back to staff area</Link></div>
        </header>
        <div className="gai-grid">
          <aside className="gai-sidebar" aria-label="Workspace tools">
            <p className="gai-eyebrow">YOUR WORKSPACE</p>
            <div className="gai-active">AI Core <span>Conversation</span></div>
            <button disabled={busy || messages.length === 0} onClick={() => { setMessages([]); setError(""); setDraft(""); }}>New conversation <span>Start fresh</span></button>
            <div className="gai-shortcuts"><p className="gai-eyebrow">START HERE</p>{shortcuts.map(([title, prompt]) => <button key={title} disabled={busy} onClick={() => setDraft(prompt)}>{title}</button>)}</div>
            <div className="gai-sidebar-note"><span className="gai-indicator" />Cloudflare Workers AI<p>One place to think, plan and talk about GameBattles.</p></div>
          </aside>
          <section className="gai-core" aria-label="GB-AI core">
            <div className="gai-core-status"><span className={`gai-indicator ${connected ? "" : "gai-offline"}`} />{state}<span>PRIVATE CHANNEL</span></div>
            <div className={`gai-orb-scene ${busy ? "gai-thinking" : ""}`} aria-hidden="true">
              <div className="gai-stars" />
              <div className="gai-orbit gai-orbit-one" /><div className="gai-orbit gai-orbit-two" />
              <svg className="gai-orb" viewBox="0 0 400 400" focusable="false">
                <defs>
                  <radialGradient id="gai-sphere"><stop offset="0" stopColor="#123f5d" /><stop offset=".74" stopColor="#061c31" /><stop offset=".96" stopColor="#1a9ed2" stopOpacity=".6" /><stop offset="1" stopColor="#8ff5ff" stopOpacity=".9" /></radialGradient>
                  <radialGradient id="gai-light"><stop stopColor="#74faff" stopOpacity=".5" /><stop offset="1" stopColor="#1d799e" stopOpacity="0" /></radialGradient>
                </defs>
                <circle cx="200" cy="200" r="157" fill="url(#gai-sphere)" />
                <g fill="none" stroke="#3dbedb" strokeWidth=".7" opacity=".45">
                  {[30, 65, 105, 140].map((radius) => <ellipse key={radius} cx="200" cy="200" rx={radius} ry="157" />)}
                  {[-100, -60, 0, 60, 100].map((offset) => <ellipse key={offset} cx="200" cy={200 + offset} rx={Math.sqrt(157 ** 2 - offset ** 2)} ry="23" />)}
                  <ellipse cx="200" cy="200" rx="157" ry="62" transform="rotate(-35 200 200)" /><ellipse cx="200" cy="200" rx="157" ry="62" transform="rotate(35 200 200)" />
                </g>
                <circle cx="160" cy="98" r="62" fill="url(#gai-light)" />
                <g fill="#b0fbff"><circle cx="99" cy="82" r="3" /><circle cx="323" cy="106" r="3" /><circle cx="58" cy="249" r="3" /><circle cx="277" cy="320" r="3" /></g>
              </svg>
              <div className="gai-orb-label"><strong>GB-AI</strong><span>GAMEBATTLES INTELLIGENCE</span></div>
              <div className="gai-platform" />
            </div>
            <div className="gai-core-caption"><p className="gai-eyebrow">YOUR SITE. YOUR DIRECTION.</p><h2>Let&apos;s build what&apos;s next.</h2><p>Ask a question. Work through an idea.<br />Keep GameBattles moving forward.</p></div>
            <section className="gai-snapshot" aria-label="Live site snapshot">
              <div><h3>Site snapshot</h3><span>{context ? "Loaded from GameBattles" : "Awaiting connection"}</span></div>
              <dl>{[["Accounts", "accounts"], ["Teams", "teams"], ["Open disputes", "open_match_disputes"], ["Site requests", "pending_site_requests"]].map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{context ? context[key].toLocaleString() : "--"}</dd></div>)}</dl>
            </section>
          </section>
          <section className="gai-chat" aria-label="Private conversation">
            <header><div><p className="gai-eyebrow">DIRECT LINE</p><h2>Talk to GB-AI</h2></div><span className="gai-private">Private</span></header>
            <div className="gai-transcript" role="log" aria-label="Conversation history" aria-live="polite" aria-relevant="additions">
              {messages.length === 0 && <div className="gai-welcome"><span className="gai-mini-orb" /><h3>Welcome to your AI workspace.</h3><p>I can help you think through GameBattles, understand the site snapshot and draft your next move.</p><p>What would you like to work on?</p></div>}
              {messages.map((message, index) => <article className={`gai-message gai-message-${message.role}`} key={index}><h3>{message.role === "user" ? "You" : "GB-AI"}</h3><p>{message.content}</p></article>)}
              {busy && <p className="gai-working" role="status">GB-AI is thinking<span>...</span></p>}
              <div ref={end} />
            </div>
            <form onSubmit={send} className="gai-composer">
              {error && <p className="gai-error" role="alert">{error}</p>}
              <label htmlFor="gai-message">Your message</label>
              <textarea id="gai-message" placeholder="Talk to GB-AI..." value={draft} maxLength={2000} disabled={busy} onChange={(event) => setDraft(event.target.value)} rows={3} />
              <div><span>{draft.length}/2,000</span><button type="submit" disabled={busy || !draft.trim()}>{busy ? "Thinking..." : "Send message"} <span aria-hidden="true">&rarr;</span></button></div>
              <p>Don&apos;t share passwords or tokens. This conversation lasts while the page is open.</p>
            </form>
          </section>
        </div>
        <footer className="gai-footer"><span><span className="gai-indicator" />Conversation &amp; read-only site context</span><p>Execution tools are not connected. Site changes, moderation, rewards, deployments and spending cannot be performed here yet.</p></footer>
      </div>
    </main>
  );
}
