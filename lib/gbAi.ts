export type GbAiMessage = { role: "user" | "assistant"; content: string };
export type GbAiContext = Record<string, number>;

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
    if (!content || content.length > (role === "user" ? 2000 : 6000)) return null;
    total += content.length;
    if (total > 24000) return null;
    messages.push({ role, content });
  }
  return messages.at(-1)?.role === "user" ? messages : null;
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
