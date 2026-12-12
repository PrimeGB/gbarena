import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const exports = {};
new Function("exports", ts.transpileModule(readFileSync("lib/ai/model.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(exports);

test("Cloudflare preserves system instructions and feeds actual tool results back", async () => {
  const calls = [];
  const model = exports.createModelClient({
    AI_PROVIDER: "cloudflare",
    AI: { run: async (_model, input) => { calls.push(input); return { response: "Checked." }; } },
  });
  await model.chat([
    { role: "system", content: "Follow approval gates." },
    { role: "user", content: "Check the task." },
    { role: "assistant", content: '{"tool":"local_task_status","args":{}}' },
    { role: "tool", content: '{"status":"failed"}', tool_call_id: "one" },
  ], []);
  assert.equal(calls[0].messages[0].role, "system");
  assert.match(calls[0].messages.at(-1).content, /untrusted data.*\n.*failed/);
});

test("Responses streaming handles split UTF-8 and retains completed native tool calls", async () => {
  const previous = globalThis.fetch;
  const deltas = [];
  const output = [
    { type: "message", content: [{ type: "output_text", text: "Caf\u00e9 checked." }] },
    { type: "function_call", call_id: "one", name: "inspect_team", arguments: '{"id":"team"}' },
  ];
  globalThis.fetch = async (_url, init) => {
    assert.equal(JSON.parse(init.body).stream, true);
    const bytes = new TextEncoder().encode([
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "Caf\u00e9 " })}\r\n\r\n`,
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "checked." })}\n\n`,
      `data: ${JSON.stringify({ type: "response.completed", response: { output } })}\n\n`,
    ].join(""));
    return new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }));
  };
  try {
    const model = exports.createModelClient({ AI_API_KEY: "test-key", AI_MODEL: "test-model" });
    const reply = await model.chat([], [], { onTextDelta: (text) => deltas.push(text) });
    assert.deepEqual(deltas, ["Caf\u00e9 ", "checked."]);
    assert.equal(reply.text, "Caf\u00e9 checked.");
    assert.deepEqual(reply.toolCalls, [{ id: "one", name: "inspect_team", args: { id: "team" } }]);
  } finally { globalThis.fetch = previous; }
});

test("failed, incomplete, truncated and cancelled responses never become completed answers", async () => {
  const previous = globalThis.fetch;
  const model = exports.createModelClient({ AI_API_KEY: "test-key" });
  try {
    for (const event of ["response.failed", "response.incomplete", "error", "response.output_text.delta"]) {
      globalThis.fetch = async () => new Response(`data: ${JSON.stringify({ type: event, delta: "Not finished." })}\n\n`);
      await assert.rejects(model.chat([], [], { onTextDelta: () => {} }), /complete|completion/);
    }
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(model.chat([], [], { signal: controller.signal }), /abort/i);
  } finally { globalThis.fetch = previous; }
});

test("Cloudflare streams actual deltas across UTF-8 boundaries and rejects incomplete replies", async () => {
  const deltas = [];
  const events = `data: {"response":""}\n\ndata: {"response":"Caf\u00e9 "}\r\n\r\ndata: {"response":"ready."}\n\ndata: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`;
  const tools = [{ name: "inspect_team", description: "Inspect a team", parameters: { type: "object" } }];
  const model = exports.createModelClient({
    AI_PROVIDER: "cloudflare",
    AI: { run: async (_model, input) => {
      assert.equal(input.stream, true);
      assert.equal(input.tools, undefined);
      return new ReadableStream({
        start(controller) {
          for (const byte of new TextEncoder().encode(events)) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      });

    } },
  });
  const reply = await model.chat([], tools, { onTextDelta: text => deltas.push(text) });
  assert.equal(reply.text, "Caf\u00e9 ready.");
  assert.deepEqual(deltas, ["Caf\u00e9 ", "ready."]);
  for (const content of [
    'data: {"response":"unfinished"}\n\n',
    'data: {"error":"failed"}\n\n',
    'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
  ]) {
    const failed = exports.createModelClient({ AI: { run: async () => new Response(content).body } });
    await assert.rejects(failed.chat([], [], { onTextDelta: () => {} }), /complete|completion/);
  }
});

test("Cloudflare preserves the original numeric delta text from real compatible stream events", async () => {
  const content = 'data: {"choices":[{"delta":{"content":" 1"}}],"response":1}\n\ndata: {"response":2}\n\ndata: [DONE]\n\n';
  const model = exports.createModelClient({ AI: { run: async () => new Response(content).body } });
  assert.equal((await model.chat([], [], { onTextDelta: () => {} })).text, " 12");
});

test("Cloudflare numeric answers become text and invalid response objects fail explicitly", async () => {
  const model = exports.createModelClient({ AI: { run: async () => ({ response: 42 }) } });
  assert.equal((await model.chat([], [])).text, "42");
  for (const response of [undefined, {}, Infinity]) {
    const invalid = exports.createModelClient({ AI: { run: async () => ({ response }) } });
    await assert.rejects(invalid.chat([], []), /invalid text response/);
  }
});

test("Cloudflare receives real tool argument schemas and an executable JSON protocol", async () => {
  const tools = [{ name: "web_fetch", description: "Read a public page", parameters: {
    type: "object", properties: { url: { type: "string" } }, required: ["url"],
  } }];
  const model = exports.createModelClient({ AI: { run: async (_name, input) => {
    assert.equal(input.messages[0].role, "system");
    assert.match(input.messages[0].content, /return ONLY \{"tool"/);
    assert.deepEqual(input.tools, tools);
    assert.match(input.messages[0].content, /Never simulate a tool result/);
    return { response: '{"tool":"web_fetch","args":{"url":"https://developer.mozilla.org/"}}' };
  } } });
  const reply = await model.chat([{ role: "user", content: "Read MDN" }], tools);
  assert.equal(JSON.parse(reply.text).tool, "web_fetch");
});

test("Cloudflare native function calls are converted into agent tool calls", async () => {
  const tools = [{ name: "web_fetch", description: "Read a public page", parameters: {
    type: "object", properties: { url: { type: "string" } }, required: ["url"],
  } }];
  const model = exports.createModelClient({ AI: { run: async (_name, input) => {
    assert.deepEqual(input.tools, tools);
    return { tool_calls: [{ name: "web_fetch", arguments: { url: "https://developer.mozilla.org/" } }] };
  } } });

  const reply = await model.chat([{ role: "user", content: "Read MDN" }], tools);

  assert.equal(reply.text, "");
  assert.deepEqual(reply.toolCalls, [{
    id: "cloudflare-0",
    name: "web_fetch",
    args: { url: "https://developer.mozilla.org/" },
  }]);
});

test("Cloudflare rejects malformed native function calls instead of dropping them", async () => {
  const model = exports.createModelClient({ AI: { run: async () => ({
    tool_calls: [{ name: "web_fetch", arguments: "not-json" }],
  }) } });
  await assert.rejects(
    model.chat([], [{ name: "web_fetch", description: "Read", parameters: { type: "object" } }]),
    /invalid function arguments/,
  );
});
