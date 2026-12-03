"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import { buildGbAiConversation, formatGbAiProgress, isRecord, parseGbAiCapabilities, parseGbAiContext, readGbAiStream, type GbAiCapabilities, type GbAiContext, type GbAiMessage, type GbAiProgress } from "@/lib/gbAi";
import AiCore from "./AiCore";
import AgentsPanel from "./AgentsPanel";
import SchedulePanel from "./SchedulePanel";
import "./gb-ai.css";

const shortcuts = [
  ["Site briefing", "Give me a concise briefing on the current site snapshot and what needs attention."],
  ["Plan the next step", "Help me prioritize the next steps for GameBattles using the current site snapshot."],
  ["Draft an update", "Draft a short plain-language community update. Ask me what has actually shipped before making claims."],
];

async function requestAi(method: "GET" | "POST" | "PATCH", signal: AbortSignal, options: {
  messages?: GbAiMessage[]; onProgress?: (progress: GbAiProgress) => void;
  conversationId?: string | null; settings?: { provider: string | null; model: string | null; revision: number };
} = {}) {
  const { messages, onProgress, conversationId, settings } = options;
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("Sign in again to use GB-AI.");
  const response = await fetch("/api/staff/gb-ai", {
    method,
    headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json", ...(onProgress ? { Accept: "application/x-ndjson" } : {}) },
    body: settings ? JSON.stringify(settings) : messages ? JSON.stringify({ messages, conversationId }) : undefined,
    signal,
    cache: "no-store",
  });
  const payload: unknown = response.ok && response.headers.get("content-type")?.includes("application/x-ndjson") && onProgress
    ? await readGbAiStream(response, onProgress)
    : await response.json();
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
  const [progress, setProgress] = useState<string[]>([]);
  const [pendingQuestion, setPendingQuestion] = useState("");
  const [progressHistory, setProgressHistory] = useState<string[][]>([]);
  const [checking, setChecking] = useState(true);
  const [workspace, setWorkspace] = useState<"conversation" | "agents" | "discord" | "site" | "schedule" | "commands">("conversation");
  const [siteView, setSiteView] = useState<"overview" | "competition" | "queues">("overview");
  const [mobileView, setMobileView] = useState<"core" | "chat">("core");
  const [partialAnswer, setPartialAnswer] = useState("");
  const [modelSettings, setModelSettings] = useState<{
    provider: string; model: string; revision: number; providers: string[]; active: string;
  } | null>(null);
  const [workerStatus, setWorkerStatus] = useState("");
  const [taskStatus, setTaskStatus] = useState<string[]>([]);
  const [capabilities, setCapabilities] = useState<GbAiCapabilities | null>(null);
  const [capabilityError, setCapabilityError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const progressSteps = useRef<string[]>([]);
  const conversationId = useRef<string | null>(null);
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
      if (!snapshot) throw new Error("The AI connection response is incomplete.");
      if (controller.signal.aborted) return;
      setContext(snapshot);
      const inventory = parseGbAiCapabilities(payload.capabilities);
      if (inventory) {
        setCapabilities(inventory);
        setCapabilityError("");
      } else {
        setCapabilities(null);
        setCapabilityError("The agent and tool inventory could not be validated.");
      }
      if (isRecord(payload.runtime)) {
        const runtime = payload.runtime;
        if (typeof runtime.blocked === "string") setError(runtime.blocked);
        const settings = runtime.settings;
        const active = runtime.active;
        if (isRecord(settings) && typeof settings.revision === "number" && isRecord(active)) {
          setModelSettings({
            provider: typeof settings.provider === "string" ? settings.provider : "",
            model: typeof settings.model === "string" ? settings.model : "",
            revision: settings.revision,
            active: `${String(active.provider)} / ${String(active.model)}`,
            providers: Array.isArray(runtime.providers) ? runtime.providers.flatMap((provider) =>
              isRecord(provider) && provider.configured === true && provider.freeVerified === true &&
              typeof provider.provider === "string" ? [provider.provider] : []) : [],
          });
        }
        if (isRecord(runtime.cloud)) {
          setWorkerStatus(runtime.cloud.enabled === true
            ? `Public-reference worker enabled. Last heartbeat: ${typeof runtime.cloud.heartbeat === "string" ? new Date(runtime.cloud.heartbeat).toLocaleString() : "not yet received"}. No cloud coding or model inference is scheduled.`
            : "Cloud reference worker is not enabled.");
        }
      }
      if (isRecord(payload.status)) {
        const status = payload.status;
        if (typeof status.error === "string") setTaskStatus([status.error]);
        else setTaskStatus([
          ...(Array.isArray(status.tasks) ? status.tasks.flatMap((task) => isRecord(task) &&
            typeof task.task_id === "string" && typeof task.status === "string"
            ? [`${task.task_id}: ${task.status} (version ${String(task.version)})`] : []) : []),
          ...(Array.isArray(status.scheduled) ? status.scheduled.flatMap((task) => isRecord(task) &&
            typeof task.name === "string" && typeof task.status === "string"
            ? [`${task.name}: ${task.status}, ${String(task.attempts)}/${String(task.max_attempts)} failed attempts. Next: ${String(task.next_run_at)}`] : []) : []),
        ]);
      }
      if (typeof payload.conversationId === "string") conversationId.current = payload.conversationId;
      if (Array.isArray(payload.messages) && payload.messages.every((message) =>
        isRecord(message) && (message.role === "user" || message.role === "assistant") && typeof message.content === "string")) {
        setMessages(payload.messages as GbAiMessage[]);
        setProgressHistory(payload.messages.filter((message) => message.role === "assistant").map(() => []));
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        const message = reason instanceof Error ? reason.message : "The AI connection could not be checked.";
        setError(message);
        setCapabilityError(message);
      }
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [allowed]);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy, progress, partialAnswer]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy || checking || !allowed) return;
    const controller = new AbortController();
    pending.current = controller;
    const conversation = buildGbAiConversation(messages, question);
    setBusy(true);
    setPendingQuestion(question);
    setDraft("");
    progressSteps.current = [];
    setProgress([]);
    setError("");
    setPartialAnswer("");
    try {
      const payload = await requestAi("POST", controller.signal, { messages: conversation, onProgress: (event) => {
        if (controller.signal.aborted || event.type === "started") return;
        if (event.type === "text_delta") {
          setPartialAnswer((previous) => (previous + event.text).slice(-8000));
          return;
        }
        const text = formatGbAiProgress(event);
        if (!text) return;
        progressSteps.current = [...progressSteps.current, text].slice(-16);
        setProgress(progressSteps.current);
      }, conversationId: conversationId.current });
      const answer = payload.answer;
      if (typeof answer !== "string" || !answer.trim()) throw new Error("GB-AI returned no answer.");
      const snapshot = parseGbAiContext(payload.context);
      if (!snapshot) throw new Error("GB-AI returned an incomplete site snapshot.");
      if (controller.signal.aborted) return;
      setMessages((previous) => [...previous, { role: "user", content: question }, { role: "assistant", content: answer }]);
      setProgressHistory((previous) => [...previous, progressSteps.current]);
      setContext(snapshot);
      if (typeof payload.conversationId === "string") conversationId.current = payload.conversationId;
    } catch (reason: unknown) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : "GB-AI could not respond.");
        setDraft((current) => current || question);
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setPendingQuestion("");
        setProgress([]);
        setPartialAnswer("");
      }
    }
  }

  async function saveModel(event: FormEvent) {
    event.preventDefault();
    if (!modelSettings || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestAi("PATCH", new AbortController().signal, { settings: {
        provider: modelSettings.provider || null, model: modelSettings.provider ? modelSettings.model : null,
        revision: modelSettings.revision,
      } });
      if (result.saved !== true || typeof result.revision !== "number") throw new Error("Model settings were not confirmed.");
      setModelSettings({ ...modelSettings, revision: result.revision,
        active: modelSettings.provider ? `${modelSettings.provider} / ${modelSettings.model}` : "Deployment configuration" });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Model settings could not be saved."); }
    finally { setBusy(false); }
  }

  if (access?.identity !== identity) {
    return <main className="gai-page"><p role="status">Checking Founder access...</p></main>;
  }
  if (!allowed || access?.error) {
    return <main className="gai-page gai-access"><h1>GB-AI</h1><p role="alert">{access?.error || "This workspace is available only to Founders with staff access."}</p><Link href="/staff/dashboard">Back to staff area</Link></main>;
  }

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
            <div className="gai-sidebar-brand"><span>Command Center</span></div>
            <nav className="gai-workspace-nav">
              <button className={workspace === "conversation" ? "gai-active" : ""} aria-pressed={workspace === "conversation"} onClick={() => { setWorkspace("conversation"); setMobileView("chat"); }}><span aria-hidden="true">&#9671;</span>Chat</button>
              <button className={workspace === "agents" ? "gai-active" : ""} aria-pressed={workspace === "agents"} onClick={() => { setWorkspace("agents"); setMobileView("core"); }}><span aria-hidden="true">&#9673;</span>Agents</button>
              {shortcuts.map(([title, prompt], index) => <button key={title} disabled={busy} onClick={() => { setDraft(prompt); setWorkspace("conversation"); setMobileView("chat"); }}><span aria-hidden="true">{["\u25ce", "\u2197", "\u270e"][index]}</span>{title}</button>)}
              <button className={workspace === "discord" ? "gai-active" : ""} aria-pressed={workspace === "discord"} onClick={() => { setWorkspace("discord"); setMobileView("core"); }}><span aria-hidden="true">&#9839;</span>Discord</button>
              <button className={workspace === "site" ? "gai-active" : ""} aria-pressed={workspace === "site"} onClick={() => { setWorkspace("site"); setMobileView("core"); }}><span aria-hidden="true">&#9638;</span>Site info</button>
              <button className={workspace === "schedule" ? "gai-active" : ""} aria-pressed={workspace === "schedule"} onClick={() => { setWorkspace("schedule"); setMobileView("core"); }}><span aria-hidden="true">&#9719;</span>Schedule</button>
              <button className={workspace === "commands" ? "gai-active" : ""} aria-pressed={workspace === "commands"} onClick={() => { setWorkspace("commands"); setMobileView("core"); }}><span aria-hidden="true">&#10003;</span>Confirmed commands</button>
            </nav>
            <div className="gai-mobile-switch"><button aria-pressed={mobileView === "core"} onClick={() => setMobileView("core")}>AI Core</button><button aria-pressed={mobileView === "chat"} onClick={() => setMobileView("chat")}>Chat</button></div>
          </aside>
          <section className="gai-core" aria-label="GameBattles Core">
            {workspace === "agents" ? <AgentsPanel capabilities={capabilities} loading={checking} error={capabilityError} /> : <>
            <AiCore thinking={busy} />
            {workspace === "discord" ? <section className="gai-context-panel" aria-label="Discord workspace"><h2>Discord</h2><div className="gai-discord-links"><a href="https://discord.com/channels/1508229536058183791" target="_blank" rel="noopener noreferrer">Open GameBattles Community &rarr;</a><button onClick={() => { setDraft("Help me plan the next steps for the GameBattles Discord community. Only describe capabilities that are actually connected."); setMobileView("chat"); }}>Discuss Discord with GB</button></div><p>Use /gb ping in Discord to check the bot. This chat does not read or send Discord messages.</p></section>
              : workspace === "schedule" ? <SchedulePanel key={identity} identity={identity} />
                : workspace === "commands" ? <section className="gai-context-panel gai-schedule" aria-label="Confirmed commands">
                    <header><h2>Worker &amp; model controls</h2></header>
                    <p>{workerStatus || "Worker status has not been loaded."}</p>
                    {modelSettings && <form onSubmit={saveModel}>
                      <p>Active model: {modelSettings.active}</p>
                      <label>Provider <select value={modelSettings.provider} disabled={busy} onChange={(event) => setModelSettings({ ...modelSettings, provider: event.target.value })}>
                        <option value="">Existing deployment configuration</option>
                        {modelSettings.providers.map((provider) => <option key={provider} value={provider}>{provider}</option>)}
                      </select></label>
                      {modelSettings.provider && <label>Model <input value={modelSettings.model} maxLength={160} required pattern="^(?:\w|@|\.|/|:|-){1,160}$" disabled={busy} onChange={(event) => setModelSettings({ ...modelSettings, model: event.target.value })} /></label>}
                      <button type="submit" disabled={busy}>Save model</button>
                      <p>New provider choices require verified zero-charge access. Credentials are never shown here.</p>
                    </form>}
                    <div className="gai-schedule-items">{taskStatus.length ? taskStatus.map((task, index) => <article key={index}><div><span>{task}</span></div></article>) : <p>No task status has been returned.</p>}</div>
                  </section>
                : workspace === "site" ? <section className="gai-context-panel" aria-label="Site information"><div className="gai-context-tabs">{(["overview", "competition", "queues"] as const).map((tab) => <button key={tab} aria-pressed={siteView === tab} onClick={() => setSiteView(tab)}>{tab === "queues" ? "Work queues" : tab}</button>)}</div><dl>{metrics.map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{context ? context[key].toLocaleString() : "--"}</dd></div>)}</dl></section>
                : null}
            </>}
          </section>
          <section className="gai-chat" aria-label="GB chat">
            <div className="gai-transcript" role="log" aria-label="Conversation history" aria-live="polite" aria-relevant="additions">
              {messages.length === 0 && !pendingQuestion && <div className="gai-welcome"><span className="gai-mini-orb" /><h3>What are we working on?</h3></div>}
              {messages.map((message, index) => <div key={index}>{message.role === "assistant" && progressHistory[Math.floor(index / 2)]?.length > 0 && <div className="gai-working">{progressHistory[Math.floor(index / 2)].map((step, stepIndex) => <p key={stepIndex}>{step}</p>)}</div>}<article className={`gai-message gai-message-${message.role}`}><h3>{message.role === "user" ? "You" : "GB"}</h3>{message.role === "assistant" ? <div className="gai-markdown"><ReactMarkdown>{message.content}</ReactMarkdown></div> : <p>{message.content}</p>}</article></div>)}
              {pendingQuestion && <article className="gai-message gai-message-user"><h3>You</h3><p>{pendingQuestion}</p></article>}
              {busy && <div className="gai-working" role="status">{progress.length ? progress.map((step, index) => <p key={index}>{step}</p>) : <p>✨ Thinking through your request…</p>}</div>}
              {busy && partialAnswer && <article className="gai-message gai-message-assistant"><h3>GB</h3><div className="gai-markdown"><ReactMarkdown>{partialAnswer}</ReactMarkdown></div></article>}
              <div ref={end} />
            </div>
            <form onSubmit={send} className="gai-composer">
              {error && <p className="gai-error" role="alert">{error}</p>}
              <label className="gai-sr-only" htmlFor="gai-message">Your message</label>
              <span id="gai-message-help" className="gai-sr-only">Press Enter to send, or Shift+Enter for a new line.</span>
              <textarea id="gai-message" aria-describedby="gai-message-help" enterKeyHint="send" placeholder="Chat..." value={draft} maxLength={2000} disabled={busy || checking} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} rows={3} />
              <div>
                <span>Enter to send · Shift+Enter for a new line</span>
                <button type="submit" aria-label="Send message" disabled={busy || checking || !draft.trim()}>
                  Send<span aria-hidden="true">↑</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}
