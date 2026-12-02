import { isAbsolute } from "node:path";

function safeModelError(value) {
  return value.slice(0, 200)
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(api[_-]?key|token|secret)\s*([:=])\s*[^\s,;]+/gi, "$1$2[redacted]")
    .replace(/([?&][^=\s]+)=([^&\s]+)/g, "$1=[redacted]")
    .replace(/\s+/g, " ");
}

export async function readModelStream(response, onProgress = () => {}) {
  if (!response.body) throw new Error("Cloud-local inference returned no stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let bytes = 0;
  let done = false;
  const consume = line => {
    if (!line.trim()) return;
    const frame = JSON.parse(line);
    if (done || frame.error || typeof frame.done !== "boolean" ||
        typeof frame.message?.content !== "string") {
      const keys = frame && typeof frame === "object" ? Object.keys(frame).slice(0, 12).join(",") : "";
      const modelError = typeof frame?.error === "string" ? `; modelError=${safeModelError(frame.error)}` : "";
      throw new Error(
        `Cloud-local inference returned an invalid stream event (keys=${keys}; done=${typeof frame?.done}; content=${typeof frame?.message?.content}; error=${typeof frame?.error}${modelError}).`,
      );
    }
    content += frame.message.content;
    if (content.length > 32000) throw new Error("Cloud-local inference exceeded its output limit.");
    if (frame.done) {
      if (frame.done_reason !== "stop") throw new Error("Cloud-local inference output was truncated.");
      done = true;
    }
    onProgress({ characters: content.length, completed: done });
  };
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 4 * 1024 * 1024) throw new Error("Cloud-local inference stream exceeded its size limit.");
      buffer += decoder.decode(next.value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        consume(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (buffer.length > 64000) throw new Error("Cloud-local inference event exceeded its size limit.");
    }
    buffer += decoder.decode();
    consume(buffer);
    if (!done || !content.trim()) throw new Error("Cloud-local inference stream did not complete.");
    return { done: true, done_reason: "stop", message: { content } };
  } finally {
    try { await reader.cancel(); }
    finally { reader.releaseLock(); }
  }
}

export function parseGeneratedTest(reply) {
  if (reply?.done !== true || typeof reply?.message?.content !== "string") {
    throw new Error("Cloud-local inference did not return a completed response.");
  }
  let generated;
  try { generated = JSON.parse(reply.message.content); }
  catch { throw new Error("Cloud-local inference returned invalid structured output."); }
  const rawContent = generated?.content;
  const content = typeof rawContent === "string" && /^```(?:js|javascript)?\r?\n[\s\S]*\r?\n```$/.test(rawContent)
    ? rawContent.replace(/^```(?:js|javascript)?\r?\n/, "").replace(/\r?\n```$/, "")
    : rawContent;
  const importsTest = typeof content === "string" &&
    /^\s*import\s*\{\s*test\s*\}\s*from\s*["']node:test["'];/m.test(content);
  const usesUnsupportedTestApi = typeof content === "string" && /\b(?:suite|describe|it)\s*\(/.test(content);
  const usesChaiAssertion = typeof content === "string" && /\bassert\.is(?:Null|NotNull|True|False|Ok|NotOk)\s*\(/.test(content);
  if (typeof content !== "string" || content.length < 80 || content.length > 12000 ||
      !content.trimStart().startsWith("import ") || content.includes("```") ||
      !content.includes("../lib/localAgentResearch.mjs") ||
      !content.includes("researchProposal") || !importsTest || usesUnsupportedTestApi || usesChaiAssertion) {
    throw new Error("The content value must be raw JavaScript importing { test } from node:test and using test() calls only, plus ../lib/localAgentResearch.mjs researchProposal; no unsupported suite/describe/it calls, Chai assertions (use assert.equal(actual, null) instead of assert.isNull), or Markdown fences.");
  }
  return content;
}

export function sandboxArguments(workspace, path, mutation) {
  if (!isAbsolute(workspace) || /[,\r\n\0]/.test(workspace) ||
      path !== "tests/cloud-runner-acceptance.test.mjs" ||
      (mutation !== undefined && (!isAbsolute(mutation) || /[,\r\n\0]/.test(mutation)))) {
    throw new Error("Invalid isolated acceptance workspace or test path.");
  }
  return [
    "run", "--rm", "--pull=never", "--network=none", "--read-only",
    "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--user=1000:1000", "--pids-limit=128", "--memory=1g", "--cpus=2",
    "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=128m",
    "--tmpfs", "/workspace/.git:ro,nosuid,nodev,noexec,size=1m",
    "--mount", `type=bind,src=${workspace},dst=/workspace,readonly`,
    ...(mutation ? ["--mount", `type=bind,src=${mutation},dst=/workspace/lib/localAgentResearch.mjs,readonly`] : []),
    "--workdir=/workspace", "gb-cloud-acceptance:verified",
    "timeout", "60", "node", "--test", path,
  ];
}
