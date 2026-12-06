import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const required = [
  "E2E_BASE_URL",
  "E2E_SUPABASE_URL",
  "E2E_SUPABASE_ANON_KEY",
  "E2E_SUPABASE_SERVICE_KEY",
  "E2E_QA_USERNAME",
  "E2E_OTHER_QA_USERNAME",
];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required browser test configuration: ${name}`);
}

const baseUrl = new URL(process.env.E2E_BASE_URL);
const supabaseUrl = new URL(process.env.E2E_SUPABASE_URL);
if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password ||
    supabaseUrl.protocol !== "https:" || supabaseUrl.username || supabaseUrl.password ||
    !supabaseUrl.hostname.endsWith(".supabase.co")) {
  throw new Error("Browser tests require HTTPS application and Supabase URLs.");
}
if (process.env.E2E_REQUIRE_ISOLATED === "true" && supabaseUrl.hostname === "rnmpfswimtnwopnddwgt.supabase.co") {
  throw new Error("Browser checks require an isolated test project.");
}
const username = process.env.E2E_QA_USERNAME;
const otherUsername = process.env.E2E_OTHER_QA_USERNAME;
if (!/^qa\./i.test(username) || !/^qa\./i.test(otherUsername) || username.toLowerCase() === otherUsername.toLowerCase()) {
  throw new Error("Browser tests require two distinct qa.* accounts.");
}

const admin = createClient(supabaseUrl.href, process.env.E2E_SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

test.afterEach(async ({ page }) => {
  if (new URL(page.url()).origin !== baseUrl.origin) return;
  const status = await page.evaluate(async ({ url, key }) => {
    const ref = new URL(url).hostname.split(".")[0];
    const session = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || "{}");
    if (!session.access_token) return null;
    const response = await fetch(`${url}/auth/v1/logout?scope=local`, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${session.access_token}` },
    });
    return response.status;
  }, { url: supabaseUrl.origin, key: process.env.E2E_SUPABASE_ANON_KEY });
  if (status !== null) expect(status).toBe(204);
});

test("QA sign-in, session persistence, privacy, staff denial, and logout", async ({ page }) => {
  const { data: profiles, error: profileError } = await admin.from("profiles")
    .select("id,username,role")
    .in("username", [username, otherUsername]);
  expect(profileError).toBeNull();
  expect(profiles).toHaveLength(2);
  const qa = profiles.find((profile) => profile.username === username);
  const other = profiles.find((profile) => profile.username === otherUsername);
  expect(qa?.role).toBe("member");
  expect(other?.role).toBe("member");

  const { data: user, error: userError } = await admin.auth.admin.getUserById(qa.id);
  expect(userError).toBeNull();
  expect(user.user?.email).toBeTruthy();
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: user.user.email,
    options: { redirectTo: new URL("/home", baseUrl).href },
  });
  expect(linkError).toBeNull();
  expect(link.properties?.action_link).toBeTruthy();
  try {
    await page.goto(link.properties.action_link, { waitUntil: "domcontentloaded" });
  } catch {
    throw new Error("QA sign-in navigation failed.");
  }
  await expect(page.getByRole("link", { name: /Hi, qa\./i })).toBeVisible({ timeout: 20_000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: /Hi, qa\./i })).toBeVisible({ timeout: 20_000 });

  const access = await page.evaluate(async ({ url, key, ownId, otherId }) => {
    const ref = new URL(url).hostname.split(".")[0];
    const session = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || "{}");
    if (!session.access_token) throw new Error("QA browser session is missing.");
    const headers = { apikey: key, authorization: `Bearer ${session.access_token}`, "content-type": "application/json" };
    const own = await fetch(`${url}/rest/v1/rpc/gb_private_profile`, {
      method: "POST", headers, body: JSON.stringify({ p_user_id: ownId }),
    });
    const other = await fetch(`${url}/rest/v1/rpc/gb_private_profile`, {
      method: "POST", headers, body: JSON.stringify({ p_user_id: otherId }),
    });
    const direct = await fetch(`${url}/rest/v1/profiles?select=email,secondary_email,date_of_birth,full_name&id=eq.${otherId}`, { headers });
    const founder = await fetch("/api/founder/notifications", { headers: { authorization: `Bearer ${session.access_token}` } });
    const ownData = await own.json();
    const otherError = await other.json();
    const directError = await direct.json();
    return {
      own: own.status,
      ownCount: Array.isArray(ownData) ? ownData.length : null,
      other: other.status,
      otherCode: otherError.code,
      direct: direct.status,
      directCode: directError.code,
      founder: founder.status,
    };
  }, { url: supabaseUrl.origin, key: process.env.E2E_SUPABASE_ANON_KEY, ownId: qa.id, otherId: other.id });
  expect(access.own).toBe(200);
  expect(access.ownCount).toBe(1);
  expect(access.other).toBe(400);
  expect(access.otherCode).toBe("P0001");
  expect(access.direct).toBe(403);
  expect(access.directCode).toBe("42501");
  expect(access.founder).toBe(403);

  await page.goto(new URL("/staff/dashboard", baseUrl).href, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("This account is not on the approved staff email list.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await page.goto(new URL("/home", baseUrl).href, { waitUntil: "domcontentloaded" });
  const logout = page.waitForResponse((response) => response.url().includes("/auth/v1/logout") && response.status() === 204);
  await page.getByRole("button", { name: "Logout" }).click();
  await logout;
  await expect(page.getByRole("link", { name: "Login", exact: true })).toBeVisible();
});
