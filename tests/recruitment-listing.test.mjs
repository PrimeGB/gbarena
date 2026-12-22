import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadRoute({ rows = [], publicIds = [], postError = null, profileError = null }) {
  const calls = [];
  const supabase = {
    from(table) {
      return {
        select(value) { calls.push([table, "select", value]); return this; },
        eq(field, value) {
          calls.push([table, "eq", field, value]);
          if (table === "profiles") {
            return Promise.resolve({
              data: publicIds.map((id) => ({ id })),
              error: profileError,
            });
          }
          return this;
        },
        in(field, values) { calls.push([table, "in", field, values]); return this; },
        order(field, options) { calls.push([table, "order", field, options]); return this; },
        range(start, end) {
          calls.push([table, "range", start, end]);
          return Promise.resolve({ data: rows.slice(start, end + 1), error: postError });
        },
      };
    },
  };
  const source = readFileSync(new URL("../app/api/recruit/route.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "console", compiled)((name) => {
    assert.equal(name, "../../../lib/supabase");
    return { supabase };
  }, exports, { error() {} });
  return { get: exports.GET, calls };
}

test("recruitment listing filters QA authors on the server and fills a page", async () => {
  const rows = Array.from({ length: 160 }, (_, index) => ({
    id: `post-${index}`, user_id: index < 60 ? "qa-user" : "member",
    author: index === 60 ? "qa.old-name" : "Member", message: "Recruiting",
  }));
  const { get, calls } = loadRoute({ rows, publicIds: ["member"] });
  const response = await get();
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.posts.length, 99);
  assert.ok(data.posts.every((post) => post.user_id === "member" && !post.author.startsWith("qa.")));
  assert.deepEqual(calls.filter((call) => call[1] === "range").map((call) => call.slice(2)), [[0, 99], [100, 199]]);
  assert.ok(calls.some((call) => call[0] === "profiles" && call[1] === "eq" && call[2] === "is_qa_account" && call[3] === false));
  assert.ok(calls.every((call) => !JSON.stringify(call).includes("email")));
});

test("recruitment listing fails closed if posts or author checks cannot be loaded", async () => {
  const row = { id: "post", user_id: "member", author: "Member", message: "Recruiting" };
  for (const options of [
    { rows: [row], postError: { message: "Post query failed" } },
    { rows: [row], profileError: { message: "Profile query failed" } },
  ]) {
    const response = await loadRoute(options).get();
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.equal(data.posts, undefined);
    assert.doesNotMatch(JSON.stringify(data), /Recruiting|query failed/);
  }
});

test("recruitment listing reports excessive filtered batches instead of silently truncating", async () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    id: `post-${index}`, user_id: "qa-user", author: "qa.user", message: "Recruiting",
  }));
  const response = await loadRoute({ rows }).get();
  assert.equal(response.status, 503);
});
