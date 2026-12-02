import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGeneratedTest, readModelStream, sandboxArguments } from "../cloud-agent/boundary.mjs";
import { researchProposal, RESEARCH_SOURCES } from "../lib/localAgentResearch.mjs";
import { resolve } from "node:path";

test("the cloud acceptance proposal fixture matches the real project contract", () => {
  const valid = {
    category: "testing",
    path: "tests/cloud-runner-acceptance.test.mjs",
    line: 1,
    source: RESEARCH_SOURCES[0],
  };
  assert.deepEqual(researchProposal(valid), valid);
  assert.equal(researchProposal({ ...valid, path: "../package.json" }), null);
  assert.equal(researchProposal({ ...valid, source: "https://example.com" }), null);
});

test("cloud-local inference reads split UTF-8 NDJSON and requires actual completion", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ done: false, message: { content: "\u00e9" } }) + "\n" +
    JSON.stringify({ done: true, done_reason: "stop", message: { content: "!" } }),
  );
  const response = new Response(new ReadableStream({ start(controller) {
    for (let index = 0; index < bytes.length; index += 3) controller.enqueue(bytes.slice(index, index + 3));
    controller.close();
  } }));
  const progress = [];
  assert.equal((await readModelStream(response, event => progress.push(event))).message.content, "\u00e9!");
  assert.deepEqual(progress, [{ characters: 1, completed: false }, { characters: 2, completed: true }]);
  for (const events of [
    [{ done: false, message: { content: "unfinished" } }],
    [{ done: true, done_reason: "length", message: { content: "truncated" } }],
    [{ done: false, message: { content: "x".repeat(32001) } }],
    [{ done: true, done_reason: "stop", message: { content: "finished" } },
      { done: false, message: { content: "late" } }],
  ]) {
    await assert.rejects(readModelStream(new Response(events.map(event => JSON.stringify(event)).join("\n"))));
  }
  await assert.rejects(readModelStream(new Response(JSON.stringify({
    error: "model failed Bearer should-not-leak api_key=hidden-secret",
  }))), error => {
    assert.match(error.message, /error=string; modelError=model failed Bearer \[redacted\] api_key=\[redacted\]/);
    assert.doesNotMatch(error.message, /should-not-leak|hidden-secret/);
    return true;
  });
});

test("cloud inference must finish and return a bounded real-project test", () => {
  const content = "import { test } from 'node:test'; import { researchProposal } from '../lib/localAgentResearch.mjs'; test('valid proposal', () => {});";
  assert.equal(parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content }) } }), content);
  assert.equal(parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content: `\`\`\`javascript\n${content}\n\`\`\`` }) } }), content);
  for (const response of [
    { done: false, message: { content: JSON.stringify({ content }) } },
    { done: true, message: { content: "not json" } },
    { done: true, message: { content: JSON.stringify({ content: "```json\n" + content + "\n```" }) } },
    { done: true, message: { content: JSON.stringify({ content: "test".repeat(4000) }) } },
  ]) assert.throws(() => parseGeneratedTest(response));
  const suiteTest = content.replace("test('valid proposal'", "suite('valid proposal'");
  assert.throws(
    () => parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content: suiteTest }) } }),
    /unsupported suite\/describe\/it calls/,
  );
  const chaiAssertion = `${content}\nassert.isNull(researchProposal(valid));`;
  assert.throws(
    () => parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content: chaiAssertion }) } }),
    /Chai assertions .* assert\.equal\(actual, null\) instead of assert\.isNull/,
  );
  const aliasedImport = content.replace("import { test }", "import { suite as test }");
  assert.throws(
    () => parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content: aliasedImport }) } }),
    /must be raw JavaScript importing \{ test \}/,
  );
});

test("acceptance cannot redirect execution to another file or inject mounts", () => {
  const args = sandboxArguments(resolve("."), "tests/cloud-runner-acceptance.test.mjs");
  assert.ok(args.includes("--network=none"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("--cap-drop=ALL"));
  assert.ok(args.some(value => value.endsWith("dst=/workspace,readonly")));
  assert.ok(!args.some(value => /docker\.sock|LOCAL_AGENT_TOKEN|GITHUB_TOKEN/.test(value)));
  assert.throws(() => sandboxArguments(resolve("."), "../other.test.mjs"));
  assert.throws(() => sandboxArguments(resolve(".") + ",readonly", "tests/cloud-runner-acceptance.test.mjs"));
  assert.throws(() => sandboxArguments(resolve("."), "tests/cloud-runner-acceptance.test.mjs", "relative.mjs"));
  assert.throws(() => sandboxArguments(resolve("."), "tests/cloud-runner-acceptance.test.mjs", resolve(".") + ",rw"));
});
