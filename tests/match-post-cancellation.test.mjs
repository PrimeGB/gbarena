import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadCancellation(result) {
  const calls = [];
  const supabase = {
    from(table) {
      calls.push(["from", table]);
      return {
        update(values, options) { calls.push(["update", values, options]); return this; },
        eq(field, value) {
          calls.push(["eq", field, value]);
          return field === "status" ? Promise.resolve(result) : this;
        },
      };
    },
  };
  const source = readFileSync(new URL("../lib/matchPosts.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => {
    assert.equal(name, "./supabase");
    return { supabase };
  }, exports);
  return { cancel: exports.cancelOpenMatchPost, calls };
}

test("cancellation succeeds only when an open post was updated", async () => {
  const { cancel, calls } = loadCancellation({ count: 1, error: null });
  assert.equal(await cancel("post"), true);
  assert.deepEqual(calls, [
    ["from", "match_posts"],
    ["update", { status: "cancelled" }, { count: "exact" }],
    ["eq", "id", "post"],
    ["eq", "status", "open"],
  ]);
  assert.equal(await loadCancellation({ count: 0, error: null }).cancel("post"), false);
});

test("cancellation reports database errors and unconfirmed updates", async () => {
  await assert.rejects(loadCancellation({ count: null, error: { message: "Denied" } }).cancel("post"), /Denied/);
  await assert.rejects(loadCancellation({ count: null, error: null }).cancel("post"), /Could not confirm/);
  await assert.rejects(loadCancellation({ count: 2, error: null }).cancel("post"), /Could not confirm/);
});
