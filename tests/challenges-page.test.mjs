import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync("app/challenges/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

async function loadPage({ sessionError = null, checkinError = null }) {
  const states = [];
  let index = 0;
  let started = false;
  const calls = [];
  const react = {
    useState(initial) {
      const position = index++;
      if (!(position in states)) states[position] = initial;
      return [states[position], (next) => { states[position] = next; }];
    },
    useEffect(effect) { if (!started) { started = true; effect(); } },
    useSyncExternalStore() { return false; },
  };
  const overview = {
    now: "2026-12-21T00:00:00Z", signed_in: true, totals: null,
    daily_schedule: [], earned: [], challenges: [],
    today: { challenge: { title: "Today's challenge", description: "Play a match" }, active: true, completed: false, stats: null },
  };
  const supabase = {
    auth: { getSession: async () => ({ data: { session: sessionError ? null : {} }, error: sessionError }) },
    async rpc(name) {
      calls.push(name);
      return name === "gb_challenge_checkin"
        ? { data: null, error: checkinError }
        : { data: overview, error: null };
    },
  };
  const mocks = {
    react,
    "@/lib/supabase": { supabase },
    "../awards/AwardArt": { default: () => null, AWARD_CSS: "", awardAccent: () => "" },
    "./challengeTrophies": { CHALLENGE_TROPHIES: [] },
  };
  const page = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), page);
  const render = () => { index = 0; return page.default(); };
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout() { return 1; }, clearTimeout() {},
    setInterval() { return 2; }, clearInterval() {},
  };
  try {
    render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { markup: renderToStaticMarkup(render()), calls };
  } finally {
    globalThis.window = originalWindow;
  }
}

test("failed daily check-in is visible while challenge progress remains available", async () => {
  const { markup, calls } = await loadPage({ checkinError: { message: "Check-in unavailable" } });
  assert.match(markup, /Daily check-in could not be recorded: Check-in unavailable/);
  assert.match(markup, /Today&#x27;s challenge/);
  assert.deepEqual(calls, ["gb_challenge_checkin", "gb_challenge_overview"]);
});

test("session errors are not mistaken for anonymous challenge progress", async () => {
  const { markup, calls } = await loadPage({ sessionError: { message: "Session unavailable" } });
  assert.match(markup, /Challenges could not be loaded: Session unavailable/);
  assert.deepEqual(calls, []);
});
