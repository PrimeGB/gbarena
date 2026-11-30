/*
  GameBattles AI — configurable model provider.

  One central place decides which model answers and how it is called. The web and
  Discord surfaces both build a client from the same env, so switching provider or
  model is an env change, never a code change.

  Supported providers (set AI_PROVIDER, or infer from the key present):
    - openai      (OpenAI or any OpenAI-compatible endpoint via AI_BASE_URL)
    - openrouter  (OpenRouter, OpenAI-compatible)
    - anthropic   (Anthropic Messages API, native tool use)
    - cloudflare  (env.AI Workers AI binding; JSON tool protocol fallback)

  Required env per provider (never invented here — missing values are reported):
    openai/openrouter: AI_API_KEY (or OPENAI_API_KEY / OPENROUTER_API_KEY), AI_MODEL
    anthropic:         AI_API_KEY (or ANTHROPIC_API_KEY), AI_MODEL
    cloudflare:        env.AI binding, AI_MODEL (defaults to the Llama model)
*/

export type AiProvider = "openai" | "openrouter" | "anthropic" | "cloudflare";

export interface ModelConfig {
  provider: AiProvider;
  model: string;
  apiKey: string | null;
  baseUrl: string;
  configured: boolean;
  /** Human-readable list of exactly what is missing to enable this provider. */
  missing: string[];
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ModelMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ModelToolCall[];
  tool_call_id?: string;
}

export interface ModelReply {
  text: string;
  toolCalls: ModelToolCall[];
}

export interface ModelClient {
  config: ModelConfig;
  chat(messages: ModelMessage[], tools: ToolSpec[], opts?: { maxTokens?: number }): Promise<ModelReply>;
}

const DEFAULT_MODELS: Record<AiProvider, string> = {
  openai: "gpt-4o",
  openrouter: "anthropic/claude-3.5-sonnet",
  anthropic: "claude-3-5-sonnet-latest",
  cloudflare: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
};

const DEFAULT_BASE: Record<AiProvider, string> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  anthropic: "https://api.anthropic.com/v1",
  cloudflare: "",
};

function str(env: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function inferProvider(env: Record<string, unknown>): AiProvider {
  const explicit = str(env, "AI_PROVIDER");
  if (explicit) {
    const normalized = explicit.toLowerCase();
    if (normalized === "openai" || normalized === "openrouter" || normalized === "anthropic" || normalized === "cloudflare") {
      return normalized;
    }
  }
  if (str(env, "ANTHROPIC_API_KEY")) return "anthropic";
  if (str(env, "OPENROUTER_API_KEY")) return "openrouter";
  if (str(env, "AI_API_KEY") || str(env, "OPENAI_API_KEY")) return "openai";
  // Never silently fall back to Cloudflare on Vercel: only use the Workers AI
  // binding when it actually exists. Otherwise default to OpenAI so the error
  // names the missing AI_API_KEY instead of a missing Cloudflare binding.
  if (env.AI) return "cloudflare";
  return "openai";
}

export function getModelConfig(env: Record<string, unknown>): ModelConfig {
  const provider = inferProvider(env);
  const model = str(env, "AI_MODEL") ?? DEFAULT_MODELS[provider];
  const baseUrl = str(env, "AI_BASE_URL") ?? DEFAULT_BASE[provider];
  const apiKey =
    provider === "anthropic"
      ? str(env, "ANTHROPIC_API_KEY", "AI_API_KEY")
      : provider === "openrouter"
        ? str(env, "OPENROUTER_API_KEY", "AI_API_KEY")
        : provider === "openai"
          ? str(env, "OPENAI_API_KEY", "AI_API_KEY")
          : null;

  const missing: string[] = [];
  if (provider === "cloudflare") {
    if (!env.AI) missing.push("Cloudflare AI binding (env.AI) is not available in this runtime.");
  } else if (!apiKey) {
    const name =
      provider === "anthropic" ? "ANTHROPIC_API_KEY" : provider === "openrouter" ? "OPENROUTER_API_KEY" : "AI_API_KEY";
    missing.push(`${name} is not set (provider: ${provider}).`);
  }
  if (provider !== "cloudflare" && !baseUrl) missing.push("AI_BASE_URL is not set.");

  return { provider, model, apiKey, baseUrl, configured: missing.length === 0, missing };
}

export function describeModelConfig(config: ModelConfig): string {
  if (config.configured) return `${config.provider}:${config.model}`;
  return `${config.provider}:${config.model} (unconfigured — ${config.missing.join(" ")})`;
}

function toOpenAiMessages(messages: ModelMessage[]): Record<string, unknown>[] {
  return messages.map((m) => {
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.tool_calls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      };
    }
    if (m.role === "tool") {
      return { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
    }
    return { role: m.role, content: m.content };
  });
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function openAiCompatibleChat(
  config: ModelConfig,
  messages: ModelMessage[],
  tools: ToolSpec[],
  maxTokens: number,
): Promise<ModelReply> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages: toOpenAiMessages(messages),
    max_tokens: maxTokens,
  };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    body.tool_choice = "auto";
  }
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
      ...(config.provider === "openrouter" ? { "HTTP-Referer": "https://gamebattles.app", "X-Title": "GameBattles GB-AI" } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Model provider ${config.provider} returned ${response.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await response.json()) as {
    choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
  };
  const message = data.choices?.[0]?.message;
  const toolCalls = (message?.tool_calls ?? []).map((c) => ({
    id: c.id,
    name: c.function.name,
    args: parseArgs(c.function.arguments),
  }));
  return { text: message?.content ?? "", toolCalls };
}

function toAnthropicMessages(messages: ModelMessage[]): { system: string; messages: Record<string, unknown>[] } {
  let system = "";
  const out: Record<string, unknown>[] = [];
  for (const m of messages) {
    if (m.role === "system") {
      system += (system ? "\n\n" : "") + m.content;
      continue;
    }
    if (m.role === "tool") {
      out.push({ role: "user", content: [{ type: "tool_result", tool_use_id: m.tool_call_id, content: m.content }] });
      continue;
    }
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      const blocks: Record<string, unknown>[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const c of m.tool_calls) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      out.push({ role: "assistant", content: blocks });
      continue;
    }
    out.push({ role: m.role, content: m.content });
  }
  return { system, messages: out };
}

async function anthropicChat(
  config: ModelConfig,
  messages: ModelMessage[],
  tools: ToolSpec[],
  maxTokens: number,
): Promise<ModelReply> {
  const { system, messages: converted } = toAnthropicMessages(messages);
  const body: Record<string, unknown> = {
    model: config.model,
    max_tokens: maxTokens,
    messages: converted,
  };
  if (system) body.system = system;
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }
  const response = await fetch(`${config.baseUrl}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Model provider anthropic returned ${response.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await response.json()) as { content?: { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[] };
  let text = "";
  const toolCalls: ModelToolCall[] = [];
  for (const block of data.content ?? []) {
    if (block.type === "text" && block.text) text += block.text;
    if (block.type === "tool_use" && block.id && block.name) {
      toolCalls.push({ id: block.id, name: block.name, args: block.input ?? {} });
    }
  }
  return { text, toolCalls };
}

async function cloudflareChat(
  env: Record<string, unknown>,
  config: ModelConfig,
  messages: ModelMessage[],
  maxTokens: number,
): Promise<ModelReply> {
  const ai = env.AI as { run(model: string, inputs: { messages: { role: string; content: string }[]; max_tokens: number }): Promise<{ response?: string }> } | undefined;
  if (!ai) throw new Error("Cloudflare AI binding is not configured.");
  const plain = messages
    .filter((m) => m.role !== "tool")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
  const result = await ai.run(config.model, { messages: plain, max_tokens: maxTokens });
  return { text: result.response ?? "", toolCalls: [] };
}

export function createModelClient(env: Record<string, unknown>): ModelClient {
  const config = getModelConfig(env);
  return {
    config,
    async chat(messages, tools, opts) {
      const maxTokens = opts?.maxTokens ?? 1200;
      if (!config.configured) {
        throw new Error(`AI model is not configured. ${config.missing.join(" ")}`);
      }
      if (config.provider === "anthropic") return anthropicChat(config, messages, tools, maxTokens);
      if (config.provider === "cloudflare") return cloudflareChat(env, config, messages, maxTokens);
      return openAiCompatibleChat(config, messages, tools, maxTokens);
    },
  };
}