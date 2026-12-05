import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../app/staff/dashboard/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function renderDashboard(hash, role = "owner", permissions = ["staff_reports"], staff = []) {
  const previousWindow = globalThis.window;
  const listeners = new Set();
  globalThis.window = {
    location: { hash },
    addEventListener: (event, listener) => {
      if (event === "hashchange") listeners.add(listener);
    },
    removeEventListener: (event, listener) => {
      if (event === "hashchange") listeners.delete(listener);
    },
  };
  const user = { id: "owner", email: "owner@example.test" };
  const states = [
    role, permissions, staff, { recent_actions: [{ action: "example_action", target_type: "example", actor_username: "Staff", created_at: "2026-01-01", reason: "Example" }] },
    null, "", [], true, false, "owner:owner@example.test",
  ];
  let stateIndex = 0;
  let notifications = 0;
  let unsubscribe;
  const mockReact = {
    ...React,
    useState: (initial) => [stateIndex < states.length ? states[stateIndex++] : initial, () => {}],
    useCallback: (callback) => callback,
    useEffect: () => {},
    useSyncExternalStore: (subscribe, getSnapshot) => {
      unsubscribe = subscribe(() => notifications++);
      return getSnapshot();
    },
  };
  const mockRequire = (name) => {
    if (name === "react") return mockReact;
    if (name === "next/link") {
      return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
    }
    if (name.endsWith("/useUser")) return { useUser: () => ({ user, loading: false }) };
    if (name.endsWith("/supabase")) return { supabase: {} };
    if (name.endsWith("/StaffPlayerPicker")) return { __esModule: true, default: () => React.createElement("input", { "aria-label": "Find a player" }) };
    if (name === "./FounderAuditCenter") return { __esModule: true, default: () => null };
    if (name === "./MascotManagement") return { __esModule: true, default: () => React.createElement("section", null, "Mascot folder") };
    if (name.endsWith(".css")) return {};
    return require(name);
  };
  try {
    const exports = {};
    new Function("require", "exports", compiled)(mockRequire, exports);
    const markup = renderToStaticMarkup(React.createElement(exports.default));
    for (const listener of listeners) listener();
    unsubscribe();
    return { markup, notifications, remainingListeners: listeners.size };
  } finally {
    globalThis.window = previousWindow;
  }
}

test("the mascot folder is available only to founders", () => {
  assert.match(renderDashboard("").markup, /href="#mascot-management"/);
  assert.match(renderDashboard("#mascot-management").markup, /Mascot folder/);
  assert.doesNotMatch(renderDashboard("", "admin", ["staff_reports"]).markup, /Mascot Folder/);
  assert.doesNotMatch(renderDashboard("#mascot-management", "admin", ["staff_reports"]).markup, /Mascot folder/);
});

test("the mascot folder shows and links to both HD images", () => {
  const component = readFileSync(new URL("../app/staff/dashboard/MascotManagement.tsx", import.meta.url), "utf8");
  const compiledComponent = ts.transpileModule(component, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiledComponent)((name) => {
    if (name.endsWith(".css")) return {};
    return require(name);
  }, exports);
  const markup = renderToStaticMarkup(React.createElement(exports.default));
  assert.match(markup, /<img[^>]+src="\/mascot-founder-hd\.webp"/);
  assert.match(markup, /<img[^>]+src="\/mascot-gamebattles-hd\.webp"/);
  assert.match(markup, /href="\/mascot-founder-hd\.webp" download/);
  assert.match(markup, /href="\/mascot-gamebattles-hd\.webp" download/);
});

test("staff work areas use browser history links and restore views from the URL", () => {
  const home = renderDashboard("");
  assert.match(home.markup, /href="#staff-access"/);
  assert.match(home.markup, /href="#reports-inbox"/);
  assert.match(home.markup, /Staff management/);
  assert.match(home.markup, /href="\/staff\/moderation"/);
  assert.match(home.markup, /href="\/staff\/forum-reports"/);
  assert.match(home.markup, /href="\/home"[^>]*>Leave staff area/);
  assert.doesNotMatch(home.markup, /staff-mobile-nav/);
  assert.doesNotMatch(home.markup, /<h3[^>]*>Trusted staff roster<\/h3>/);
  assert.match(home.markup, /href="#staff-audit"/);
  assert.equal(home.notifications, 1);
  assert.equal(home.remainingListeners, 0);

  for (const [hash, heading] of [
    ["#staff-access", "Assign staff access"],
    ["#reports-inbox", "Reports and enforcement inbox"],
    ["#staff-directory", "Trusted staff roster"],
    ["#staff-audit", "Recent staff actions"],
    ["#staff-work-areas", "Staff work areas"],
    ["#unknown", "Staff work areas"],
  ]) {
    const { markup } = renderDashboard(hash);
    assert.match(markup, new RegExp(`<h2[^>]*>${heading}</h2>`));
    if (hash !== "#staff-work-areas" && hash !== "#unknown") {
      assert.match(markup, /href="#staff-work-areas"[^>]*>← Back to work areas/);
    }
  }

  for (const hash of ["#staff-access", "#staff-directory"]) {
    const { markup } = renderDashboard(hash);
    assert.match(markup, /<h2[^>]*>Assign staff access<\/h2>/);
    assert.match(markup, /<h2[^>]*>Trusted staff roster<\/h2>/);
  }
});

test("staff management keeps editing controls collapsed and respects role boundaries", () => {
  const staff = [
    { user_id: "founder", username: "FounderUser", position: "Founder", duties: "Leads the site", is_owner: true },
    { user_id: "admin", username: "AdminUser", position: "Administrator", duties: "Manages staff", is_owner: false },
    { user_id: "moderator", username: "ModUser", position: "Moderator", duties: "Helps players", is_owner: false },
  ];
  const founder = renderDashboard("#staff-access", "owner", [], staff).markup;
  assert.match(founder, /<details class="staff-management-credit">/);
  assert.match(founder, /Currently authorized: None/);
  assert.match(founder, /Help players, review reports, and moderate the community/);
  assert.doesNotMatch(founder, /What will this staff member do\?/);
  assert.match(founder, /<details class="staff-management-editor"><summary>Manage AdminUser<\/summary>/);
  assert.match(founder, /<details class="staff-management-editor"><summary>Manage ModUser<\/summary>/);
  assert.doesNotMatch(founder, /Manage FounderUser/);

  const admin = renderDashboard("#staff-access", "admin", ["manage_staff", "staff_directory"], staff).markup;
  assert.doesNotMatch(admin, /staff-management-credit|Manage FounderUser|Manage AdminUser/);
  assert.match(admin, /<details class="staff-management-editor"><summary>Manage ModUser<\/summary>/);
  assert.doesNotMatch(admin, /<option value="admin"/);
  assert.match(admin, /Reason for rank change/);
  assert.match(admin, /Reason for directory change/);
  assert.match(admin, /Remove staff access/);
});

test("administrators grant awards directly while other staff can recommend them", () => {
  const owner = renderDashboard("").markup;
  assert.match(owner, /Recommended awards/);
  assert.match(owner, /Review site changes proposed by staff/);
  assert.doesNotMatch(owner, /Recommend an award|Propose site changes for Founder review/);
  const admin = renderDashboard("", "admin", ["awards", "award_recommendation"]).markup;
  assert.match(admin, /Awards management/);
  assert.doesNotMatch(admin, /Recommend an award/);

  for (const role of ["staff", "referee"]) {
    const markup = renderDashboard("", role, ["award_recommendation"]).markup;
    assert.match(markup, /Recommend an award/);
    assert.doesNotMatch(markup, /Awards management/);
  }
});

test("credit management appears for administrators only when granted", () => {
  const permissions = ["awards", "award_recommendation"];
  assert.doesNotMatch(renderDashboard("", "admin", permissions).markup, /<h3[^>]*>Credits<\/h3>/);
  assert.match(renderDashboard("", "admin", [...permissions, "credit_management"]).markup, /<h3[^>]*>Credits<\/h3>/);
});

test("forum reports return to the staff dashboard", () => {
  const forumReports = readFileSync(new URL("../app/staff/forum-reports/page.tsx", import.meta.url), "utf8");
  assert.match(forumReports, /href="\/staff\/dashboard"[^>]*>Back to staff dashboard/);
});
