export type GbAiMessage = { role: "user" | "assistant"; content: string };
export type GbAiContext = Record<string, number>;
export type GbAiProgress =
  | { type: "started" }
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; name: string }
  | { type: "tool_finished"; name: string; ok: boolean; needsApproval: boolean };

export const GB_AI_CONTEXT_FIELDS = [
  "accounts", "teams", "matches", "open_match_posts", "active_tournaments",
  "open_match_disputes", "open_staff_cases", "pending_feedback", "pending_site_requests",
] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
