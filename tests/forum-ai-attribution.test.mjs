import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadRoute(createClient) {
  const exports = {};
  const code = ts.transpileModule(readFileSync("app/api/staff/forum/gb-ai/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", code)((name) => {
    if (name === "@opennextjs/cloudflare") return { getCloudflareContext: () => { throw new Error("Vercel runtime"); } };
    if (name === "@supabase/supabase-js") return { createClient };
    throw new Error(`Unexpected import ${name}`);
  }, exports);
  return exports;
}

function mockClients({ staffAccess = true, portal = true, attributionFails = false } = {}) {
  const calls = [];
  const createClient = (_url, key) => {
    if (key === "anon-test") {
      return {
        auth: { getUser: async () => ({ data: { user: { id: "staff-user-id" } }, error: null }) },
        rpc: async (name) => ({
          data: name === "has_staff_permission" ? staffAccess : name === "staff_has_portal_access" ? portal : null,
          error: null,
        }),
        from(table) {
          if (table === "forum_replies") {
            return {
              insert: (rows) => ({
                select: () => ({
                  single: async () => {
                    calls.insert = rows[0];
                    return { data: { id: 91 }, error: null };
                  },
                }),
              }),
            };
          }
          throw new Error(`Unexpected user table ${table}`);
        },
      };
    }

    if (key === "service-test") {
      return {
        from(table) {
          assert.equal(table, "forum_replies");
          return {
            update: (values) => {
              calls.update = values;
              const filters = {};
              return {
                eq(column, value) {
                  filters[column] = value;
                  return this;
                },
                select() {
                  return this;
                },
                async maybeSingle() {
                  calls.filters = filters;
                  return {
                    data: !attributionFails && filters.user_id === "staff-user-id" ? { id: filters.id } : null,
                    error: null,
                  };
                },
              };
            },
          };
        },
      };
    }
    throw new Error("Unexpected Supabase key.");
  };
  return { calls, createClient };
}

function request(payload) {
  return new Request("https://gamebattles.app/api/staff/forum/gb-ai", {
    method: "POST",
    headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

test("GB-Staff reply attribution requires authorized staff and only changes their own post", async () => {
  const previous = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-test";
  try {
    for (const permissions of [{ staffAccess: false }, { portal: false }]) {
      const regular = mockClients(permissions);
      const denied = await loadRoute(regular.createClient).POST(request({ action: "label_reply", replyId: 73 }));
      assert.equal(denied.status, 403);
      assert.equal(regular.calls.update, undefined);
    }

    const staff = mockClients();
    const response = await loadRoute(staff.createClient).POST(request({ action: "label_reply", replyId: 73 }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { updated: true, replyId: 73 });
    assert.deepEqual(staff.calls.update, { author: "GB-Staff" });
    assert.deepEqual(staff.calls.filters, { id: 73, user_id: "staff-user-id" });
  } finally {
    if (previous.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous.url;
    if (previous.anon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previous.anon;
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.service;
  }
});

test("GB-Staff reply creation preserves the staff user's reply and server attribution", async () => {
  const previous = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-test";
  try {
    const staff = mockClients();
    const response = await loadRoute(staff.createClient).POST(request({
      action: "create_reply", postId: 8, message: "  Update from GB-Staff  ",
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { posted: true, replyId: 91, author: "GB-Staff" });
    assert.deepEqual(staff.calls.insert, { post_id: 8, message: "Update from GB-Staff" });
    assert.deepEqual(staff.calls.update, { author: "GB-Staff" });
    assert.deepEqual(staff.calls.filters, { id: 91, user_id: "staff-user-id" });
  } finally {
    if (previous.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous.url;
    if (previous.anon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previous.anon;
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.service;
  }
});

test("GB-Staff reply creation identifies a saved reply when attribution fails so it is not retried", async () => {
  const previous = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-test";
  try {
    const staff = mockClients({ attributionFails: true });
    const response = await loadRoute(staff.createClient).POST(request({
      action: "create_reply", postId: 8, message: "Update from GB-Staff",
    }));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "The reply was posted, but GB-Staff attribution failed. Do not retry this message.",
      posted: true,
      replyId: 91,
    });
    assert.equal(staff.calls.insert.post_id, 8);
  } finally {
    if (previous.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous.url;
    if (previous.anon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previous.anon;
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.service;
  }
});
