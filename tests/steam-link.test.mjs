import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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
  let fetches = 0;
  const admin = {
    auth: { getUser: async () => options.invalidAuth
      ? { data: { user: null }, error: {} }
      : { data: { user: { id: userId } }, error: null } },
    from: () => { throw new Error("Steam must not write an identity table"); },
  };
  const state = compile("../app/api/steam/state.ts", {});
  const dependencies = { "@/lib/paypalServer": { adminClient: () => admin }, "../state": state };
  const login = compile("../app/api/steam/login/route.ts", dependencies);
  const callback = compile("../app/api/steam/callback/route.ts", dependencies, async (url, init) => {
    fetches++;
    assert.equal(init.redirect, "error");
    if (url === "https://steamcommunity.com/openid/login") {
      assert.equal(init.body.get("openid.mode"), "check_authentication");
      return new Response(options.proof || "is_valid:true\n");
    }
    assert.equal(url, `https://steamcommunity.com/profiles/${steamId}?xml=1`);
    return new Response(options.profile || "<steamID><![CDATA[PlayableName]]></steamID>");
  });
  async function initiate(headers = {}) {
    return login.POST(new Request(`${origin}/api/steam/login`, {
      method: "POST", headers: { authorization: "Bearer token", origin, ...headers },
    }));
  }
  async function assertion() {
    const response = await initiate();
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const authUrl = new URL((await response.json()).url);
    const url = new URL(authUrl.searchParams.get("openid.return_to"));
    const params = {
      "openid.ns": "http://specs.openid.net/auth/2.0", "openid.mode": "id_res",
      "openid.op_endpoint": "https://steamcommunity.com/openid/login",
      "openid.claimed_id": `https://steamcommunity.com/openid/id/${steamId}`,
      "openid.identity": `https://steamcommunity.com/openid/id/${steamId}`,
      "openid.return_to": url.href,
      "openid.response_nonce": `${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}nonce`,
      "openid.assoc_handle": "handle",
      "openid.signed": "op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
      "openid.sig": "signature",
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return { url, cookie };
  }
  const complete = (flow, cookie = flow.cookie) =>
    callback.GET(new Request(flow.url, { headers: cookie ? { cookie } : {} }));
  return { initiate, assertion, complete, fetches: () => fetches };
}

test("Steam sign-in requires authentication and same-origin requests", async () => {
  const f = fixture();
  assert.equal((await f.initiate({ authorization: "" })).status, 401);
  assert.equal((await f.initiate({ origin: "https://attacker.example" })).status, 403);
  assert.equal((await fixture({ invalidAuth: true }).initiate()).status, 401);
});

test("Steam sign-in suggests a name without saving a numeric identifier or claiming ownership", async () => {
  const f = fixture();
  const flow = await f.assertion();
  const response = await f.complete(flow);
  const url = new URL(response.headers.get("location"));
  assert.equal(url.searchParams.get("steam_name"), "PlayableName");
  assert.ok(!url.href.includes(steamId));
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal(f.fetches(), 2);
});

test("invalid state, signed fields and Steam proof cannot produce a name", async () => {
  const f = fixture();
  const flow = await f.assertion();
  assert.equal(new URL((await f.complete(flow, "")).headers.get("location")).searchParams.get("steam_error"), "invalid_state");
  flow.url.searchParams.set("openid.identity", "https://attacker.example/");
  assert.equal(new URL((await f.complete(flow)).headers.get("location")).searchParams.get("steam_error"), "invalid");
  assert.equal(f.fetches(), 0);
  const badProof = fixture({ proof: "is_valid:false\n" });
  const result = await badProof.complete(await badProof.assertion());
  assert.equal(new URL(result.headers.get("location")).searchParams.get("steam_error"), "invalid");
});

test("a numeric SteamID64 is never offered as a playable name", async () => {
  const f = fixture({ profile: `<steamID><![CDATA[${steamId}]]></steamID>` });
  const response = await f.complete(await f.assertion());
  assert.equal(new URL(response.headers.get("location")).searchParams.get("steam_error"), "unavailable");
});
