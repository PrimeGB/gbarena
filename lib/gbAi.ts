export type GbAiMessage = { role: "user" | "assistant"; content: string };
export type GbAiContext = Record<string, number>;
export type GbAiProgress =
  | { type: "started" }
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; name: string }
  | { type: "tool_finished"; name: string; ok: boolean; needsApproval: boolean };

export type GbAiAgentState = "available" | "blocked" | "online" | "configured" | "offline" | "disabled";
export type GbAiConnectionState = "connected" | "configured" | "available" | "needs_connection" | "disabled";
export type GbAiAgentCapability = {
  id: string;
  name: string;
  kind: "on_demand" | "background";
  state: GbAiAgentState;
  detail: string;
};
export type GbAiToolCapability = {
  name: string;
  description: string;
  risk: string;
  approval: string;
  permission: string;
};
export type GbAiConnectionCapability = {
  name: string;
  state: GbAiConnectionState;
  detail: string;
};
export type GbAiCapabilities = {
  agents: GbAiAgentCapability[];
  tools: GbAiToolCapability[];
  connections: GbAiConnectionCapability[];
};

export const GB_AI_CONTEXT_FIELDS = [
  "accounts", "teams", "matches", "open_match_posts", "active_tournaments",
  "open_match_disputes", "open_staff_cases", "pending_feedback", "pending_site_requests",
] as const;

const AGENT_STATES: GbAiAgentState[] = ["available", "blocked", "online", "configured", "offline", "disabled"];
const CONNECTION_STATES: GbAiConnectionState[] = ["connected", "configured", "available", "needs_connection", "disabled"];
const PROGRESS_LABELS: Record<string, { icon: string; label: string }> = {
  web_search: { icon: "🔎", label: "Searching public sources" },
  web_fetch: { icon: "📖", label: "Reading a public source" },
  web_deep_research: { icon: "🌐", label: "Researching across public sources" },
  memory_recall: { icon: "🧠", label: "Checking saved project knowledge" },
  memory_remember: { icon: "📌", label: "Saving verified project knowledge" },
  project_search: { icon: "🔍", label: "Searching project context" },
  project_read: { icon: "📄", label: "Reading project context" },
  project_architecture: { icon: "🏗️", label: "Reviewing project structure" },
  inspect_team: { icon: "🎮", label: "Checking GameBattles data" },
  specialist_panel: { icon: "🤝", label: "Reviewing specialist findings" },
  delegate: { icon: "🤝", label: "Consulting a specialist" },
  local_agent_status: { icon: "🟢", label: "Checking worker status" },
  local_create_task: { icon: "🛠️", label: "Creating a development task" },
  local_list_tasks: { icon: "📋", label: "Checking development tasks" },
  local_task_status: { icon: "⏱️", label: "Checking task progress" },
  local_task_checkpoint: { icon: "🧷", label: "Reviewing task recovery details" },
  discord_guild_info: { icon: "💬", label: "Checking Discord details" },
  discord_list_channels: { icon: "💬", label: "Checking Discord channels" },
  discord_list_roles: { icon: "💬", label: "Checking Discord roles" },
  vercel_list_deployments: { icon: "🚀", label: "Checking deployment status" },
  cloudflare_list_workers: { icon: "☁️", label: "Checking Worker status" },
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

export function parseGbAiCapabilities(value: unknown): GbAiCapabilities | null {
  if (!isRecord(value) || !Array.isArray(value.agents) || !Array.isArray(value.tools) || !Array.isArray(value.connections)) return null;
  const agents: GbAiAgentCapability[] = [];
  for (const item of value.agents) {
    if (!isRecord(item) || !validString(item.id, 80) || !validString(item.name, 120) ||
        (item.kind !== "on_demand" && item.kind !== "background") ||
        typeof item.state !== "string" || !AGENT_STATES.includes(item.state as GbAiAgentState) ||
        !validString(item.detail, 400)) return null;
    agents.push({ id: item.id, name: item.name, kind: item.kind, state: item.state as GbAiAgentState, detail: item.detail });
  }
  const tools: GbAiToolCapability[] = [];
  for (const item of value.tools) {
    if (!isRecord(item) || !validString(item.name, 80) || !validString(item.description, 400) ||
        !validString(item.risk, 40) || !validString(item.approval, 60) || !validString(item.permission, 60)) return null;
    tools.push({ name: item.name, description: item.description, risk: item.risk, approval: item.approval, permission: item.permission });
  }
  const connections: GbAiConnectionCapability[] = [];
  for (const item of value.connections) {
    if (!isRecord(item) || !validString(item.name, 120) ||
        typeof item.state !== "string" || !CONNECTION_STATES.includes(item.state as GbAiConnectionState) ||
        !validString(item.detail, 400)) return null;
    connections.push({ name: item.name, state: item.state as GbAiConnectionState, detail: item.detail });
  }
  return { agents, tools, connections };
}

export function formatGbAiProgress(progress: GbAiProgress): string | null {
  if (progress.type === "started" || progress.type === "text_delta") return null;
  const presentation = PROGRESS_LABELS[progress.name] ??
    (progress.name.startsWith("inspect_") ? { icon: "🎮", label: "Checking GameBattles data" }
      : progress.name.startsWith("discord_") ? { icon: "💬", label: "Working with Discord" }
        : progress.name.startsWith("local_") ? { icon: "🛠️", label: "Checking task coordination" }
          : progress.name.startsWith("memory_") ? { icon: "🧠", label: "Checking shared project knowledge" }
            : progress.name.startsWith("project_") ? { icon: "📂", label: "Checking project information" }
              : progress.name.startsWith("scheduler_") ? { icon: "🗓️", label: "Checking scheduled work" }
                : progress.name.startsWith("vercel_") ? { icon: "🚀", label: "Checking deployment information" }
                  : progress.name.startsWith("cloudflare_") ? { icon: "☁️", label: "Checking Cloudflare information" }
                    : { icon: "🧭", label: "Checking a connected capability" });
  if (progress.type === "tool_started") return `${presentation.icon} ${presentation.label}...`;
  if (progress.needsApproval) return `⏳ Waiting for Founder confirmation: ${presentation.label.toLowerCase()}.`;
  return progress.ok
    ? `✅ Done: ${presentation.label.toLowerCase()}.`
    : `⚠️ Could not complete: ${presentation.label.toLowerCase()}.`;
}

export function parseGbAiMessages(value: unknown): GbAiMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) return null;
  const messages: GbAiMessage[] = [];
  let total = 0;
  for (const [index, message] of value.entries()) {
    const role = index % 2 === 0 ? "user" : "assistant";
    if (!isRecord(message) || message.role !== role || typeof message.content !== "string") return null;
    const content = message.content.trim();
    if (!content || content.length > (role === "user" ? 2000 : 8000)) return null;
    total += content.length;
    if (total > 24000) return null;
    messages.push({ role, content });
  }
  return messages.at(-1)?.role === "user" ? messages : null;
}

export function buildGbAiConversation(history: GbAiMessage[], question: string): GbAiMessage[] {
  const messages: GbAiMessage[] = [{ role: "user", content: question }];
  let total = question.length;
  for (let index = history.length - 2; index >= 0 && messages.length < 11; index -= 2) {
    const user = history[index];
    const assistant = history[index + 1];
    if (user.role !== "user" || assistant.role !== "assistant") break;
    const length = user.content.length + assistant.content.length;
    if (total + length > 24000) break;
    messages.unshift(user, assistant);
    total += length;
  }
  return messages;
}

export function parseGbAiContext(value: unknown): GbAiContext | null {
  if (!isRecord(value)) return null;
  const context: GbAiContext = {};
  for (const field of GB_AI_CONTEXT_FIELDS) {
    const count = value[field];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return null;
    context[field] = count;
  }
  return context;
}

export async function readGbAiStream(response: Response, onProgress: (progress: GbAiProgress) => void): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error("GB-AI returned an empty response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: Record<string, unknown> | null = null;
  const consume = (line: string) => {
    if (!line.trim()) return;
    if (line.length > 65536) throw new Error("GB-AI returned an oversized progress update.");
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error("GB-AI returned an invalid progress update.");
    }
    if (!isRecord(event) || result) throw new Error("GB-AI returned an invalid progress update.");
    if (event.type === "error") throw new Error(typeof event.error === "string" ? event.error : "GB-AI could not respond.");
    if (event.type === "result") {
      result = event;
    } else if (event.type === "started") {
      onProgress({ type: "started" });
    } else if (event.type === "text_delta" && typeof event.text === "string" && event.text.length > 0 && event.text.length <= 16000) {
      onProgress({ type: "text_delta", text: event.text });
    } else if (event.type === "tool_started" && typeof event.name === "string" && /^[a-z0-9_]{1,80}$/i.test(event.name)) {
      onProgress({ type: "tool_started", name: event.name });
    } else if (event.type === "tool_finished" && typeof event.name === "string" && /^[a-z0-9_]{1,80}$/i.test(event.name) && typeof event.ok === "boolean" && typeof event.needsApproval === "boolean") {
      onProgress({ type: "tool_finished", name: event.name, ok: event.ok, needsApproval: event.needsApproval });
    } else {
      throw new Error("GB-AI returned an invalid progress update.");
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        consume(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      if (buffer.length > 65536) throw new Error("GB-AI returned an oversized progress update.");
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (!result) throw new Error("GB-AI stopped before returning an answer.");
    return result;
  } catch (error) {
    try {
      await reader.cancel();
    } catch (cancelError) {
      console.error("GB-AI stream cleanup failed.", cancelError instanceof Error ? cancelError.name : "UnknownError");
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}
