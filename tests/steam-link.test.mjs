import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only-steam-signing-key";
const origin = "https://arena.example";
const userId = "11111111-1111-4111-8111-111111111111";
const steamId = "76561198000000001";

function compile(path, dependencies, fetchImpl) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "fetch", output)(
    (name) => dependencies[name] || require(name), exports, fetchImpl,
  );
  return exports;
}

function fixture(options = {}) {
  let row = options.row ? { ...options.row } : null;
  let checks = 0;
  let authToken;
  const admin = {
    auth: { getUser: async (token) => {
      authToken = token;
      return options.invalidAuth
        ? { data: { user: null }, error: {} }
        : { data: { user: { id: userId } }, error: null };
    } },
    from: (table) => {
      assert.equal(table, "gaming_identity_links");
      let action = "select";
      let values;
      const filters = [];
      const query = {
        select: () => query,
        eq: (key, value) => { filters.push((record) => record[key] === value); return query; },
        neq: (key, value) => { filters.push((record) => record[key] !== value); return query; },
        gt: (key, value) => { filters.push((record) => record[key] > value); return query; },
        lte: (key, value) => { filters.push((record) => record[key] <= value); return query; },
        update: (value) => { action = "update"; values = value; return query; },
        insert: (value) => { action = "insert"; values = value; return query; },
        single: async () => execute(),
        maybeSingle: async () => execute(),
      };
      function execute() {
        if (options.databaseError) return { data: null, error: { code: "XX000" } };
        if (action === "insert") {
          if (row) return { data: null, error: { code: "23505" } };
          row = { ...values };
        } else if (!row || !filters.every((filter) => filter(row))) {
          return { data: null, error: null };
        } else if (action === "update") {
          if (values.status === "verified" && options.duplicateIdentity) {
            return { data: null, error: { code: "23505" } };
          }
          row = { ...row, ...values };
        }
        return { data: { ...row }, error: null };
      }
      return query;
    },
  };
  const state = compile("../app/api/steam/state.ts", {});
  const dependencies = { "@/lib/paypalServer": { adminClient: () => admin }, "../state": state };
  const login = compile("../app/api/steam/login/route.ts", dependencies);
  const callback = compile("../app/api/steam/callback/route.ts", dependencies, async (url, init) => {
    checks++;
    assert.equal(url, "https://steamcommunity.com/openid/login");
    assert.equal(init.body.get("openid.mode"), "check_authentication");
    assert.equal(init.body.has("state"), false);
    assert.equal(init.redirect, "error");
    if (options.expireDuringVerification) row.verification_expires_at = new Date(Date.now() - 1000).toISOString();
    if (options.fetchError) throw new Error("Steam unavailable");
    return new Response(options.proof || "ns:http://specs.openid.net/auth/2.0\nis_valid:true\n");
  });
  async function initiate(headers = {}) {
    return login.POST(new Request(`${origin}/api/steam/login`, {
      method: "POST",
      headers: { authorization: "Bearer valid-access-token", origin, ...headers },
    }));
  }
  async function assertion() {
    const response = await initiate();
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const authUrl = new URL((await response.json()).url);
    const returnUrl = new URL(authUrl.searchParams.get("openid.return_to"));
    const params = {
      "openid.ns": "http://specs.openid.net/auth/2.0",
      "openid.mode": "id_res",
      "openid.op_endpoint": "https://steamcommunity.com/openid/login",
      "openid.claimed_id": `https://steamcommunity.com/openid/id/${steamId}`,
      "openid.identity": `https://steamcommunity.com/openid/id/${steamId}`,
      "openid.return_to": returnUrl.href,
      "openid.response_nonce": `${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}nonce`,
      "openid.assoc_handle": "provider-issued-handle",
      "openid.signed": "op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
      "openid.sig": "provider-signature",
    };
    for (const [key, value] of Object.entries(params)) returnUrl.searchParams.set(key, value);
    return { url: returnUrl, cookie, response };
  }
  const complete = (flow, cookie = flow.cookie) =>
    callback.GET(new Request(flow.url, { headers: cookie ? { cookie } : {} }));
  return { login, initiate, assertion, complete, row: () => row, checks: () => checks, token: () => authToken };
}

function errorOf(response) {
  return new URL(response.headers.get("location")).searchParams.get("steam_error");
}

test("initiation validates bearer auth, rejects cross-origin requests, and creates browser-bound pending state", async () => {
  const f = fixture();
  assert.equal((await f.initiate({ authorization: "" })).status, 401);
  assert.equal((await f.initiate({ origin: "https://attacker.example" })).status, 403);
  assert.equal(f.row(), null);
  assert.equal((await fixture({ invalidAuth: true }).initiate()).status, 401);
  const flow = await f.assertion();
  assert.equal(f.token(), "valid-access-token");
  assert.match(flow.response.headers.get("set-cookie"), /__Host-steam-link=.*HttpOnly; SameSite=Lax;.*Secure/);
  assert.equal(f.row().status, "pending");
  assert.equal(f.row().verified_account_id, null);
  assert.ok(Date.parse(f.row().verification_expires_at) > Date.now());
  assert.ok(!flow.cookie.includes("valid-access-token"));
  assert.ok(!flow.cookie.includes(process.env.SUPABASE_SERVICE_ROLE_KEY));
});

test("only Steam-verified raw ID is persisted, with no identity prefill or credentials in redirect", async () => {
  const f = fixture();
  const flow = await f.assertion();
  const response = await f.complete(flow);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `${origin}/profile/edit?platform=pc&steam_link=verified`);
  assert.equal(f.row().user_id, userId);
  assert.equal(f.row().verified_account_id, steamId);
  assert.equal(f.row().status, "verified");
  assert.equal(f.row().verification_method, "steam_openid");
  assert.ok(f.row().verified_at);
  assert.equal(f.row().verification_expires_at, null);
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
});

test("only the signed-in owner can unlink a verified Steam identity and start a fresh link", async () => {
  const f = fixture();
  const flow = await f.assertion();
  await f.complete(flow);
  const request = (headers = {}) => new Request(`${origin}/api/steam/login`, {
    method: "DELETE", headers: { authorization: "Bearer valid-access-token", origin, ...headers },
  });
  assert.equal((await f.login.DELETE(request({ authorization: "" }))).status, 401);
  assert.equal((await f.login.DELETE(request({ origin: "https://attacker.example" }))).status, 403);
  assert.equal(f.row().status, "verified");
  assert.equal((await f.login.DELETE(request())).status, 200);
  assert.equal(f.row().status, "expired");
  assert.equal(f.row().verified_account_id, null);
  assert.equal((await f.login.DELETE(request())).status, 409);
  assert.equal((await f.initiate()).status, 200);
  const other = fixture({ row: {
    user_id: "22222222-2222-4222-8222-222222222222", provider: "steam",
    status: "verified", verified_account_id: steamId,
  } });
  assert.equal((await other.login.DELETE(request())).status, 409);
  assert.equal(other.row().status, "verified");
});

test("restoring a consumed cookie cannot replay callback or check provider again", async () => {
  const f = fixture();
  const flow = await f.assertion();
  await f.complete(flow);
  assert.equal(errorOf(await f.complete(flow)), "expired_or_replayed");
  assert.equal(f.checks(), 1);
});

test("concurrent callbacks consume persistent state exactly once", async () => {
  const f = fixture();
  const flow = await f.assertion();
  const responses = await Promise.all([f.complete(flow), f.complete(flow)]);
  assert.equal(responses.filter((r) => new URL(r.headers.get("location")).searchParams.get("steam_link") === "verified").length, 1);
  assert.equal(f.checks(), 1);
});

test("missing, forged, duplicate, and cross-browser cookies cannot bind an account", async () => {
  const f = fixture();
  const flow = await f.assertion();
  const other = await fixture().assertion();
  for (const cookie of ["", `${flow.cookie}x`, `${flow.cookie}; ${flow.cookie}`, other.cookie]) {
    assert.equal(errorOf(await f.complete(flow, cookie)), "invalid_state");
  }
  assert.equal(f.row().status, "pending");
  assert.equal(f.checks(), 0);
});

test("expired signed state marks only its matching pending row expired without contacting Steam", async () => {
  const f = fixture();
  const flow = await f.assertion();
  const [name, value] = flow.cookie.split("=");
  const state = JSON.parse(Buffer.from(value.split(".")[0], "base64url").toString());
  state.expires = Date.now() - 1;
  f.row().verification_expires_at = new Date(state.expires).toISOString();
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  const sig = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update(`steam-link-v1:${payload}`).digest("base64url");
  const expiredCookie = `${name}=${payload}.${sig}`;
  assert.equal(errorOf(await f.complete(flow, expiredCookie)), "expired_or_replayed");
  assert.equal(f.checks(), 0);
  assert.equal(f.row().status, "expired");
  assert.equal(f.row().verified_account_id, null);
  assert.equal(errorOf(await f.complete(flow, expiredCookie)), "expired_or_replayed");
});

test("server-side expiry prevents verification even when the browser cookie is not expired", async () => {
  const f = fixture();
  const flow = await f.assertion();
  f.row().verification_expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal(errorOf(await f.complete(flow)), "expired_or_replayed");
  assert.equal(f.row().status, "expired");
  assert.equal(f.checks(), 0);
});

test("state expiring during provider verification cannot become verified", async () => {
  const f = fixture({ expireDuringVerification: true });
  const flow = await f.assertion();
  assert.equal(errorOf(await f.complete(flow)), "expired_or_replayed");
  assert.equal(f.row().status, "expired");
  assert.equal(f.row().verified_account_id, null);
});

test("an expired restored cookie never downgrades previously verified Steam ownership", async () => {
  const f = fixture();
  const flow = await f.assertion();
  await f.complete(flow);
  const original = { ...f.row() };
  const [name, value] = flow.cookie.split("=");
  const state = JSON.parse(Buffer.from(value.split(".")[0], "base64url").toString());
  state.expires = Date.now() - 1000;
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  const sig = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(`steam-link-v1:${payload}`).digest("base64url");
  assert.equal(errorOf(await f.complete(flow, `${name}=${payload}.${sig}`)), "expired_or_replayed");
  assert.deepEqual(f.row(), original);
  assert.equal((await f.initiate()).status, 409);
  assert.deepEqual(f.row(), original);
});

for (const [label, mutate] of [
  ["wrong return_to", (url) => url.searchParams.set("openid.return_to", `${origin}/api/steam/callback`)],
  ["unsigned identity", (url) => url.searchParams.set("openid.signed", "return_to,response_nonce,assoc_handle,op_endpoint")],
  ["identity mismatch", (url) => url.searchParams.set("openid.identity", "https://steamcommunity.com/openid/id/76561198000000002")],
  ["untrusted provider", (url) => url.searchParams.set("openid.op_endpoint", "https://attacker.example")],
  ["incorrect namespace", (url) => url.searchParams.set("openid.ns", "not-openid")],
  ["stale nonce", (url) => url.searchParams.set("openid.response_nonce", "2000-01-01T00:00:00Znonce")],
  ["duplicate fields", (url) => url.searchParams.append("openid.claimed_id", "76561198000000002")],
  ["missing signature", (url) => url.searchParams.delete("openid.sig")],
]) {
  test(`rejects ${label} without trusting supplied Steam ID`, async () => {
    const f = fixture();
    const flow = await f.assertion();
    mutate(flow.url);
    assert.equal(errorOf(await f.complete(flow)), "invalid");
    assert.equal(f.row().verified_account_id, null);
    assert.equal(f.checks(), 0);
  });
}

test("forged or misleading provider proof fails and cannot be retried with restored cookie", async () => {
  for (const proof of ["is_valid:false\n", "prefix_is_valid:true\n", "is_valid:trueish\n", "is_valid:true\nis_valid:false\n"]) {
    const f = fixture({ proof });
    const flow = await f.assertion();
    assert.equal(errorOf(await f.complete(flow)), "invalid");
    assert.equal(f.row().status, "failed");
    assert.equal(f.row().verified_account_id, null);
    assert.equal(errorOf(await f.complete(flow)), "expired_or_replayed");
  }
});

test("provider outage, cancellation, and identity collision return explicit failures", async () => {
  for (const [options, expected] of [
    [{ fetchError: true }, "unavailable"],
    [{ duplicateIdentity: true }, "account_already_linked"],
  ]) {
    const f = fixture(options);
    assert.equal(errorOf(await f.complete(await f.assertion())), expected);
    assert.equal(f.row().verified_account_id, null);
  }
  const f = fixture();
  const flow = await f.assertion();
  flow.url.searchParams.set("openid.mode", "cancel");
  assert.equal(errorOf(await f.complete(flow)), "cancelled");
  assert.equal(f.checks(), 0);
  assert.equal(f.row().status, "failed");
});

test("a fresh initiation invalidates old state and existing verified identities cannot be downgraded", async () => {
  const f = fixture();
  const old = await f.assertion();
  const fresh = await f.assertion();
  assert.equal(errorOf(await f.complete(old)), "expired_or_replayed");
  await f.complete(fresh);
  assert.equal((await f.initiate()).status, 409);
  assert.equal(f.row().verified_account_id, steamId);
  assert.equal(f.row().status, "verified");
});

test("database failures fail closed and do not issue state", async () => {
  const response = await fixture({ databaseError: true }).initiate();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(await response.json(), { error: "unavailable" });
});

test("production initiation requires HTTPS while local development remains usable", async () => {
  for (const [host, expected] of [["arena.example", 403], ["localhost", 200]]) {
    const f = fixture();
    const response = await f.login.POST(new Request(`http://${host}/api/steam/login`, {
      method: "POST", headers: { authorization: "Bearer valid-access-token" },
    }));
    assert.equal(response.status, expected);
    if (expected === 403) assert.equal(f.row(), null);
  }
});
