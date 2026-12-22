import { expect, test } from "@playwright/test";

const base = "http://127.0.0.1:3131";
const api = "http://127.0.0.1:19876";
const userId = "00000000-0000-0000-0000-000000000001";

function item(index, text = `Community moment ${index}`) {
  return {
    id: `award:${index}`,
    kind: "award",
    text,
    href: "/awards",
    at: "2026-12-21T18:00:00+00:00",
    team_id: null,
    user_id: userId,
    user_ids: [userId],
    favorited: false,
  };
}

async function mockApi(page, handler) {
  await page.route(`${api}/**`, async (route) => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: { ...headers, "access-control-allow-methods": "*" } });
      return;
    }
    const response = await handler(request);
    await route.fulfill({ status: response?.status || 200, json: response?.body ?? [], headers });
  });
}

async function signInFixture(page) {
  const token = `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ sub: userId, exp: 4102444800 })).toString("base64url")}.test`;
  await page.addInitScript(({ id, accessToken }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: accessToken, refresh_token: "test", expires_at: 4102444800,
      token_type: "bearer", user: { id, aud: "authenticated", updated_at: "2026-01-01T00:00:00Z" },
    }));
  }, { id: userId, accessToken: token });
}

test("public activity loads and paginates without signing in on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let cursor;
  await mockApi(page, async (request) => {
    if (request.url().endsWith("/rpc/gb_recent_activity")) {
      return { body: Array.from({ length: 50 }, (_, index) => item(index + 1)) };
    }
    if (request.url().endsWith("/rpc/gb_recent_activity_page")) {
      cursor = request.postDataJSON();
      return { body: [item(51), item(52)] };
    }
  });
  await page.goto(`${base}/activity`);
  await expect(page.getByText("Community moment 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to save or react." })).toBeVisible();
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByText("Community moment 52", { exact: true })).toBeVisible();
  expect(cursor).toMatchObject({ p_before_id: "award:50", p_before_at: "2026-12-21T18:00:00+00:00" });
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("feed failures do not appear as empty activity", async ({ page }) => {
  await mockApi(page, async (request) => request.url().endsWith("/rpc/gb_recent_activity")
    ? { status: 503, body: { message: "Feed unavailable" } } : undefined);
  await page.goto(`${base}/activity`);
  await expect(page.getByRole("alert").filter({ hasText: "Could not load activity" })).toBeVisible();
  await expect(page.getByText("No updates from the last 48 hours yet.", { exact: false })).toHaveCount(0);
});

test("switching tabs ignores a slower earlier feed response", async ({ page }) => {
  await signInFixture(page);
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  await mockApi(page, async (request) => {
    if (request.url().endsWith("/rpc/gb_recent_activity")) {
      markStarted();
      await new Promise((resolve) => setTimeout(resolve, 900));
      return { body: [item(1, "Stale feed item")] };
    }
    if (request.url().endsWith("/rpc/gb_user_activity_favorites")) {
      return { body: [item(2, "Saved favorite")] };
    }
  });
  await page.goto(`${base}/activity`);
  await started;
  await page.getByRole("button", { name: "Favorites" }).click();
  await expect(page.getByText("Saved favorite")).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(page.getByText("Stale feed item")).toHaveCount(0);
});

test("application lookup errors block submission until a successful retry", async ({ page }) => {
  await signInFixture(page);
  let attempts = 0;
  await mockApi(page, async (request) => {
    if (request.url().endsWith("/rpc/gb_my_ambassador_application")) {
      attempts += 1;
      return attempts === 1 ? { status: 503, body: { message: "Lookup unavailable" } } : { body: [] };
    }
  });
  await page.goto(`${base}/ambassadors/apply`);
  await expect(page.getByRole("alert").filter({ hasText: "Could not check your application" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send application" })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Send application" })).toBeVisible();
});

test("creator referral lookup failures are retryable rather than reported as missing links", async ({ page }) => {
  let unavailable = true;
  await mockApi(page, async (request) => {
    if (request.url().endsWith("/rpc/gb_ambassador_resolve")) {
      return unavailable ? { status: 503, body: { message: "Unavailable" } } : { body: [] };
    }
  });
  await page.goto(`${base}/amb/example`);
  await expect(page.getByText("Link temporarily unavailable")).toBeVisible();
  await expect(page.getByText("Link not found")).toHaveCount(0);
  unavailable = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Link not found")).toBeVisible();
});
