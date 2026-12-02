import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGeneratedTest, sandboxArguments } from "../cloud-agent/boundary.mjs";
import { resolve } from "node:path";

test("cloud inference must finish and return a bounded real-project test", () => {
  const content = "import { test } from 'node:test'; import { researchProposal } from '../lib/localAgentResearch.mjs'; test('valid proposal', () => {});";
  assert.equal(parseGeneratedTest({ done: true, message: { content: JSON.stringify({ content }) } }), content);
  for (const response of [
    { done: false, message: { content: JSON.stringify({ content }) } },
    { done: true, message: { content: "not json" } },
    { done: true, message: { content: JSON.stringify({ content: "test".repeat(4000) }) } },
  ]) assert.throws(() => parseGeneratedTest(response));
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
