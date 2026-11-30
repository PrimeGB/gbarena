"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import { isRecord, parseGbAiContext, type GbAiContext, type GbAiMessage } from "@/lib/gbAi";
import AiCore from "./AiCore";
import SchedulePanel from "./SchedulePanel";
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
  const [trace, setTrace] = useState<{ name: string; ok: boolean; risk?: string; error?: string }[]>([]);
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);
  const [workspace, setWorkspace] = useState<"conversation" | "discord" | "site" | "schedule" | "commands">("conversation");
  const [siteView, setSiteView] = useState<"overview" | "competition" | "queues">("overview");
  const [mobileView, setMobileView] = useState<"core" | "chat">("core");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [motionOverride, setMotionOverride] = useState(false);
  const [motionError, setMotionError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const allowed = access?.identity === identity && access.allowed;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = true;
    const update = () => setReducedMotion(preference.matches);
    preference.addEventListener("change", update);
    void Promise.resolve().then(() => {
      if (!active) return;
      update();
      try {
        setMotionOverride(localStorage.getItem("gb-ai-motion") === "enabled");
      } catch {
        setMotionError("The RGB motion preference could not be loaded.");
      }
    });
    return () => { active = false; preference.removeEventListener("change", update); };
  }, []);

  function toggleMotion() {
    const next = !motionOverride;
    try {
      localStorage.setItem("gb-ai-motion", next ? "enabled" : "system");
      setMotionOverride(next);
      setMotionError("");
    } catch {
      setMotionError("The RGB motion preference could not be saved.");
    }
  }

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
      setTrace(Array.isArray(payload.trace) ? (payload.trace as { name: string; ok: boolean; risk?: string; error?: string }[]) : []);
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
  const metrics = siteView === "competition"
    ? [["Matches", "matches"], ["Match posts", "open_match_posts"], ["Tournaments", "active_tournaments"]]
    : siteView === "queues"
      ? [["Disputes", "open_match_disputes"], ["Staff cases", "open_staff_cases"], ["Feedback", "pending_feedback"], ["Site requests", "pending_site_requests"]]
      : [["Accounts", "accounts"], ["Teams", "teams"], ["Matches", "matches"]];
  return (
    <main className="gai-page">
      <div className="gai-shell">
        <div className="gai-grid" data-mobile-view={mobileView}>
          <aside className="gai-sidebar" aria-label="Workspace tools">
            <div className="gai-sidebar-brand"><h1>GB-AI</h1><span>Founder workspace</span></div>
            <nav className="gai-workspace-nav">
              <button className={workspace === "conversation" ? "gai-active" : ""} aria-pressed={workspace === "conversation"} onClick={() => { setWorkspace("conversation"); setMobileView("chat"); }}><span aria-hidden="true">&#9671;</span>Conversation</button>
              {shortcuts.map(([title, prompt], index) => <button key={title} disabled={busy} onClick={() => { setDraft(prompt); setWorkspace("conversation"); setMobileView("chat"); }}><span aria-hidden="true">{["\u25ce", "\u2197", "\u270e"][index]}</span>{title}</button>)}
              <button className={workspace === "discord" ? "gai-active" : ""} aria-pressed={workspace === "discord"} onClick={() => { setWorkspace("discord"); setMobileView("core"); }}><span aria-hidden="true">&#9839;</span>Discord</button>
              <button className={workspace === "site" ? "gai-active" : ""} aria-pressed={workspace === "site"} onClick={() => { setWorkspace("site"); setMobileView("core"); }}><span aria-hidden="true">&#9638;</span>Site info</button>
              <button className={workspace === "schedule" ? "gai-active" : ""} aria-pressed={workspace === "schedule"} onClick={() => { setWorkspace("schedule"); setMobileView("core"); }}><span aria-hidden="true">&#9719;</span>Schedule</button>
              <button className={workspace === "commands" ? "gai-active" : ""} aria-pressed={workspace === "commands"} onClick={() => { setWorkspace("commands"); setMobileView("core"); }}><span aria-hidden="true">&#10003;</span>Confirmed commands</button>
            </nav>
            <button className="gai-new-chat" disabled={busy || messages.length === 0} onClick={() => { setMessages([]); setError(""); setDraft(""); setWorkspace("conversation"); }}>+ New conversation</button>
            <div className="gai-sidebar-bottom"><span><span className="gai-indicator" />GB-AI model</span><Link href="/staff/dashboard">&larr; Staff area</Link></div>
            <div className="gai-mobile-switch"><button aria-pressed={mobileView === "core"} onClick={() => setMobileView("core")}>AI Core</button><button aria-pressed={mobileView === "chat"} onClick={() => setMobileView("chat")}>Chat</button></div>
          </aside>
          <section className="gai-core" aria-label="GB-AI core">
            <div className="gai-core-status"><span><span className={`gai-indicator ${connected ? "" : "gai-offline"}`} />{state}</span>{reducedMotion && <button className="gai-motion-toggle" type="button" aria-pressed={motionOverride} onClick={toggleMotion}>{motionOverride ? "Pause RGB motion" : "Enable RGB motion"}</button>}<span>PRIVATE / FOUNDER</span></div>
            {motionError && <p className="gai-motion-error" role="alert">{motionError}</p>}
            <AiCore thinking={busy} motionOverride={motionOverride} />
            {workspace === "discord" ? <section className="gai-context-panel" aria-label="Discord workspace"><h2>Discord</h2><div className="gai-discord-links"><a href="https://discord.com/channels/1508229536058183791" target="_blank" rel="noopener noreferrer">Open GameBattles Community &rarr;</a><button onClick={() => { setDraft("Help me plan the next steps for the GameBattles Discord community. Only describe capabilities that are actually connected."); setMobileView("chat"); }}>Discuss Discord with GB-AI</button></div><p>Use /gb ping in Discord to check the bot. This chat does not read or send Discord messages.</p></section>
              : workspace === "schedule" ? <SchedulePanel key={identity} identity={identity} />
                : workspace === "commands" ? <section className="gai-context-panel gai-schedule" aria-label="Confirmed commands">
                    <header><h2>Confirmed commands</h2><span>No automation connected</span></header>
                    <p>Active commands and their verified run status will appear here when automation is connected. Schedule entries are plans only.</p>
                    <div className="gai-schedule-items"><article><div><strong>Example only: Daily news draft</strong><span>Not active &middot; No automation is running for this example</span></div></article></div>
                  </section>
                : workspace === "site" ? <section className="gai-context-panel" aria-label="Site information"><div className="gai-context-tabs">{(["overview", "competition", "queues"] as const).map((tab) => <button key={tab} aria-pressed={siteView === tab} onClick={() => setSiteView(tab)}>{tab === "queues" ? "Work queues" : tab}</button>)}</div><dl>{metrics.map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{context ? context[key].toLocaleString() : "--"}</dd></div>)}</dl></section>
                : <div className="gai-core-bottom"><span>AI CORE / {busy ? "PROCESSING" : "STANDBY"}</span><span>Conversation &amp; site context</span></div>}
          </section>
          <section className="gai-chat" aria-label="Private conversation">
            <header><h2>Conversation</h2><span className="gai-private">GB-AI</span></header>
            <div className="gai-transcript" role="log" aria-label="Conversation history" aria-live="polite" aria-relevant="additions">
              {messages.length === 0 && <div className="gai-welcome"><span className="gai-mini-orb" /><h3>What are we working on?</h3></div>}
              {messages.map((message, index) => <article className={`gai-message gai-message-${message.role}`} key={index}><h3>{message.role === "user" ? "You" : "GB-AI"}</h3><p>{message.content}</p></article>)}
              {trace.length > 0 && <p className="gai-working" role="status">Tools used: {trace.map((t) => `${t.name}${t.ok ? "" : " (failed)"}`).join(", ")}</p>}
              {busy && <p className="gai-working" role="status">GB-AI is thinking<span>...</span></p>}
              <div ref={end} />
            </div>
            <form onSubmit={send} className="gai-composer">
              {error && <p className="gai-error" role="alert">{error}</p>}
              <label className="gai-sr-only" htmlFor="gai-message">Your message</label>
              <textarea id="gai-message" placeholder="Talk to GB-AI..." value={draft} maxLength={2000} disabled={busy} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} rows={3} />
              <div><span>{draft.length}/2,000</span><button type="submit" disabled={busy || !draft.trim()}>{busy ? "Thinking..." : "Send message"} <span aria-hidden="true">&rarr;</span></button></div>
              <p>Private session &middot; Tools enabled &middot; Destructive actions need Founder confirmation</p>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}
