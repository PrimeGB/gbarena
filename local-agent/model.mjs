// Local model runtime (Ollama by default). Configurable; not assumed installed.
// The model only ever sees local code and task text — never sent to the cloud.

import { config } from "./config.mjs";

export async function modelChat(messages) {
  // Test hook only: a scripted local reply sequence (never a remote fallback).
  if (process.env.LOCAL_AGENT_SCRIPT) {
    let script;
    try {
      script = JSON.parse(process.env.LOCAL_AGENT_SCRIPT);
    } catch {
      throw new Error("LOCAL_AGENT_SCRIPT is not valid JSON.");
    }
    const next = Array.isArray(script) ? script.shift() : null;
    process.env.LOCAL_AGENT_SCRIPT = JSON.stringify(script);
    if (next === null || next === undefined) return "No further actions.";
    return typeof next === "string" ? next : JSON.stringify(next);
  }
  const response = await fetch(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      messages,
      stream: false,
      options: { temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Ollama ${response.status}: ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  return data.message?.content ?? "";
}

// The local model uses a single JSON tool object per turn (no native tool API).
export function parseToolCall(raw) {
  const text = String(raw).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const tryParse = (candidate) => {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && typeof value.tool === "string" && value.tool) {
        return { tool: value.tool, args: value.args && typeof value.args === "object" ? value.args : {} };
      }
      return null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(text);
  if (direct) return direct;
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) return tryParse(text.slice(first, last + 1));
  return null;
}

export async function isAvailable() {
  try {
    const response = await fetch(`${config.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
    return response.ok;
  } catch {
    return false;
  }
}