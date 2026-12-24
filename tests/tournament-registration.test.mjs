import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  return exports;
}

const display = load("lib/tournamentDisplay.ts");
const Component = load("app/tournaments/TournamentsClient.tsx", {
  "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
  "../../lib/supabase": { supabase: {} },
  "../../lib/useUser": { useUser: () => ({ user: null }) },
  "../../lib/gamingAccounts": { gamingGameLabel: () => "" },
  "../../lib/tournamentDisplay": display,
  "../components/GetCreditsBox": { default: () => null },
  "../components/TournamentDisclaimerBox": { default: () => null },
}).default;

function render(registrationOpen, startsAt, entryKind) {
  const tournament = {
    id: "event", title: "Test tournament", status: "upcoming", registration_open: registrationOpen,
    starts_at: startsAt, entry_kind: entryKind, platform: null, is_free: true,
    entry_fee_credits: 0, prize_credits: 0,
  };
  return renderToStaticMarkup(React.createElement(Component, { initialTournaments: [tournament] }));
}

test("team and player tournaments remain closed until manually opened with a future date", () => {
  const future = new Date(Date.now() + 86400000).toISOString();
  for (const kind of ["team", "player"]) {
    for (const [open, date] of [[false, null], [false, future], [true, null]]) {
      const markup = render(open, date, kind);
      assert.match(markup, /Registration closed/i);
      assert.doesNotMatch(markup, /Sign In To Register/);
    }
    assert.match(render(false, null, kind), /Crossplay/);
  }
  const event = { status: "upcoming", registration_open: true, starts_at: future };
  assert.equal(display.tournamentRegistrationOpen(event, Date.now()), true);
  assert.equal(display.tournamentRegistrationOpen(event, null), false);
  assert.equal(display.tournamentRegistrationOpen(event, Date.now() + 172800000), false);
  assert.equal(display.tournamentRegistrationOpen({ ...event, status: "live" }, Date.now()), false);
});

test("the tournament hub announces the email without inventing events", () => {
  const emptyMarkup = renderToStaticMarkup(React.createElement(Component));
  assert.match(emptyMarkup, /A site-wide email will let everyone know when our next tournament is posted/);
  assert.match(emptyMarkup, /logo-emblem\.png/);
  assert.doesNotMatch(emptyMarkup, /Free Community Cups|Solo tournaments|More ways to compete in Battlefield 6/);

  const eventMarkup = render(false, null, "team");
  assert.match(eventMarkup, /Test tournament/);
  assert.match(eventMarkup, /Registration closed/i);
});

test("the Kill Race research notice is shown in the staff tournament view only", () => {
  function renderStaff(allowed, user = { id: "staff" }, checkedUser = user) {
    const states = [allowed, false, false, false, checkedUser];
    const StaffPage = load("app/staff/tournaments/page.tsx", {
      react: {
        ...React,
        useState: (initial) => [states.length ? states.shift() : initial, () => {}],
        useEffect: () => {},
        useCallback: (callback) => callback,
        useRef: (initial) => ({ current: initial }),
      },
      "next/link": { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) },
      "@/lib/useUser": { useUser: () => ({ user, loading: false }) },
      "@/lib/supabase": { supabase: {} },
      "@/lib/ladderCatalog": { ladderPlatforms: [] },
    }).default;
    return renderToStaticMarkup(React.createElement(StaffPage));
  }
  const staffMarkup = renderStaff(true);
  assert.match(staffMarkup, /Warzone Kill Race - In development/);
  assert.match(staffMarkup, /Automatic tracking is not available/);
  assert.match(staffMarkup, /This notice does not create an event or open registration/);
  assert.doesNotMatch(renderStaff(false), /Warzone Kill Race/);
  const switchedMember = renderStaff(true, { id: "member" }, { id: "staff" });
  assert.doesNotMatch(switchedMember, /Warzone Kill Race|Create Tournament/);
  assert.match(switchedMember, /Loading/);
  const signedBackIn = renderStaff(true, { id: "staff" }, { id: "staff" });
  assert.doesNotMatch(signedBackIn, /Warzone Kill Race|Create Tournament/);
  const signedOut = renderStaff(true, null);
  assert.doesNotMatch(signedOut, /Warzone Kill Race|Create Tournament/);
  assert.match(signedOut, /Please sign in/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Component)), /Warzone Kill Race/);
});
