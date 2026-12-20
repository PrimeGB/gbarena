import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync("app/awards/page.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

test("the awards page offers categories and links to seasons and challenges", () => {
  const mocks = {
    "@/lib/supabase": { supabase: {} },
    "./AwardArt": { default: () => null, AWARD_CSS: "", awardAccent: () => "#fff" },
    "./showcase.css": {},
    "../components/SeasonHonours": { SeasonBadge: () => null },
  };
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  const markup = renderToStaticMarkup(React.createElement(exports.default));
  assert.match(markup, /Awards &amp; Achievements/i);
  assert.match(markup, /Explore the collection/);
  assert.doesNotMatch(markup, /From your first victory to the moments that make a legend/);
  for (const category of ["Yearly", "Monthly", "Weekly", "Weekend", "Automatic", "Hard to Earn", "Staff"]) {
    assert.match(markup, new RegExp(category));
  }
  assert.match(markup, /Special Awards/);
  assert.match(markup, /href="\/challenges"/);
  assert.match(markup, /href="\/awards\/gb-og"/);
  assert.match(markup, /Click to claim/);
  assert.doesNotMatch(markup, /awards-hall/);
});

test("GB-OG artwork renders with unique SVG definitions for multiple awards", () => {
  const artCompiled = ts.transpileModule(readFileSync("app/awards/OgAwardArt.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", artCompiled)(require, exports);
  const markup = renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(exports.default),
    React.createElement(exports.default)));
  assert.equal((markup.match(/aria-label="GB-OG award"/g) || []).length, 2);
  assert.equal((markup.match(/<canvas/g) || []).length, 2);
  const ids = [...markup.matchAll(/id="(og-[^"]+)"/g)].map((match) => match[1]);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, ids.length);
});

test("creator program awards have distinct artwork and accessible names", () => {
  const creatorCompiled = ts.transpileModule(readFileSync("app/awards/CreatorAwardArt.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", creatorCompiled)(require, exports);
  const affiliate = renderToStaticMarkup(React.createElement(exports.default, { name: "GB Affiliate" }));
  const ambassador = renderToStaticMarkup(React.createElement(exports.default, { name: "GB Ambassador" }));
  assert.match(affiliate, /aria-label="GB Affiliate"/);
  assert.match(ambassador, /aria-label="GB Ambassador"/);
  assert.notEqual(affiliate.replaceAll("Affiliate", "Creator").replaceAll("AFFILIATE", "CREATOR"),
    ambassador.replaceAll("Ambassador", "Creator").replaceAll("AMBASSADOR", "CREATOR"));
});

test("award filters use scheduled cadence and preserve how-to-earn details", async () => {
  const states = [];
  let index = 0;
  const react = {
    useState(initial) {
      const position = index++;
      if (!(position in states)) states[position] = initial;
      return [states[position], (next) => { states[position] = next; }];
    },
    useEffect(fn) { if (!states.effect) { states.effect = true; fn(); } },
  };
  const awards = [
    { name: "On Fire Trophy", award_group: "Login Rewards", purpose: "Sign in three days in a row.", auto: true },
    { name: "Frostbite Trophy", award_group: "Events", purpose: "Win 3 ladder matches.", auto: true, cadences: ["weekly"] },
    { name: "Daily Grind Trophy", award_group: "Daily Challenges", purpose: "Each day of the week has a different challenge.", auto: true },
    { name: "GB-OG", award_group: "Legacy", purpose: "Original GameBattles player.", auto: false, cadences: [] },
  ];
  const mocks = {
    react,
    "@/lib/supabase": { supabase: { rpc: () => Promise.resolve({ data: awards, error: null }) } },
    "./AwardArt": { default: () => null, AWARD_CSS: "", awardAccent: () => "#fff" },
    "./showcase.css": {},
    "../components/SeasonHonours": { SeasonBadge: () => null },
  };
  const exports = {};
  new Function("require", "exports", compiled)((name) => mocks[name] || require(name), exports);
  const render = () => { index = 0; return exports.default(); };
  const find = (element, predicate) => {
    if (!element || typeof element !== "object") return null;
    if (predicate(element)) return element;
    for (const child of [element.props?.children].flat(Infinity)) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  };
  render();
  await new Promise((resolve) => setTimeout(resolve, 0));
  let page = render();
  let markup = renderToStaticMarkup(page);
  assert.match(markup, /EARN ME/);
  assert.match(markup, /Sign in three days in a row/);
  assert.match(markup, /Win 3 ladder matches/);
  assert.doesNotMatch(markup, /Click here to claim GB-OG/);
  find(page, (el) => el.type === "button" && el.props.children === "Weekly").props.onClick();
  page = render();
  markup = renderToStaticMarkup(page);
  assert.match(markup, /Frostbite Trophy/);
  assert.doesNotMatch(markup.split('<section id="explore"')[1], /Daily Grind Trophy/);
  assert.doesNotMatch(markup, /Click here to claim GB-OG/);
  find(page, (el) => el.type === "button" && el.props.children === "Special Awards").props.onClick();
  page = render();
  markup = renderToStaticMarkup(page);
  assert.match(markup, /Click here to claim GB-OG/);
  find(page, (el) => el.type === "button" && el.props.children === "Season").props.onClick();
  page = render();
  markup = renderToStaticMarkup(page);
  assert.match(markup, /Season honours/);
  assert.match(markup, /href="\/champions"/);
  find(page, (el) => el.type === "input" && el.props.type === "search").props.onChange({ target: { value: "nonexistent" } });
  assert.match(renderToStaticMarkup(render()), /No awards found here yet/);
});

test("GB-OG claims submit the applicant's details and surface review errors", async () => {
  const claimCompiled = ts.transpileModule(readFileSync("app/awards/gb-og/page.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const states = [];
  let index = 0;
  const calls = [];
  const react = { useState(initial) {
    const position = index++;
    if (!(position in states)) states[position] = initial;
    return [states[position], (next) => { states[position] = next; }];
  } };
  const mocks = {
    react,
    "@/lib/useUser": { useUser: () => ({ user: { id: "player" }, loading: false }) },
    "@/lib/supabase": { supabase: { rpc: async (name, args) => {
      calls.push({ name, args });
      return calls.length === 1 ? { error: { message: "Already awaiting review" } } : { error: null };
    } } },
    "../AwardArt": { default: () => null },
    "../showcase.css": {},
  };
  const exports = {};
  new Function("require", "exports", claimCompiled)((name) => mocks[name] || require(name), exports);
  const render = () => { index = 0; return exports.default(); };
  const findAll = (element, type) => {
    if (!element || typeof element !== "object") return [];
    return [...(element.type === type ? [element] : []),
      ...[element.props?.children].flat(Infinity).flatMap((child) => findAll(child, type))];
  };
  let page = render();
  const inputs = [...findAll(page, "input"), ...findAll(page, "textarea")];
  [" OldName ", " #5 ", " I played competitive ladders. ", " old screenshots "].forEach((value, i) => inputs[i].props.onChange({ target: { value } }));
  page = render();
  await findAll(page, "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(calls[0], { name: "gb_submit_og_gb_claim", args: {
    old_username: "OldName", old_rank: "#5", claim_details: "I played competitive ladders.", proof: "old screenshots",
  } });
  assert.match(renderToStaticMarkup(render()), /Already awaiting review/);
  await findAll(render(), "form")[0].props.onSubmit({ preventDefault() {} });
  assert.match(renderToStaticMarkup(render()), /staff review queue/);
});

test("signing in from the GB-OG claim returns to the claim page", () => {
  const claimCompiled = ts.transpileModule(readFileSync("app/awards/gb-og/page.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mocks = {
    "@/lib/useUser": { useUser: () => ({ user: null, loading: false }) },
    "@/lib/supabase": { supabase: {} },
    "../AwardArt": { default: () => null },
    "../showcase.css": {},
  };
  const exports = {};
  new Function("require", "exports", claimCompiled)((name) => mocks[name] || require(name), exports);
  assert.match(renderToStaticMarkup(React.createElement(exports.default)), /href="\/login\?next=%2Fawards%2Fgb-og"/);
});

test("old claim links redirect to GB-OG", () => {
  const redirectCompiled = ts.transpileModule(readFileSync("app/awards/og-gb/page.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  let destination;
  new Function("require", "exports", redirectCompiled)((name) =>
    name === "next/navigation" ? { redirect: (path) => { destination = path; } } : require(name), exports);
  exports.default();
  assert.equal(destination, "/awards/gb-og");
});

test("home and support links use the same name as the awards page", () => {
  for (const path of ["app/page.tsx", "app/home/page.tsx", "app/components/MobileHome.tsx", "app/support/page.tsx"]) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /href="\/awards"[^>]*>\s*Awards &amp; Achievements/, path);
    assert.doesNotMatch(source, /Awards &amp; Trophies/, path);
  }
});

test("award catalog uses aggregate rarity and recent-achievement evidence", () => {
  const migration = readFileSync("supabase/migrations/20261220150000_public_award_ownership_rarity.sql", "utf8");
  const awardsPage = readFileSync("app/awards/page.tsx", "utf8");
  assert.match(migration, /ownership_count/);
  assert.match(migration, /recent_count/);
  assert.match(migration, /Legendary/);
  assert.match(migration, /Rare/);
  assert.match(migration, /%@mailinator\.com/);
  assert.match(awardsPage, /Recently earned/);
  assert.match(awardsPage, /award\.rarity/);
  assert.doesNotMatch(awardsPage, /World Champion Trophy.*Legendary/);
});

test("award details provide copy and downloadable share-card actions", () => {
  const source = readFileSync("app/components/AwardDetailsDialog.tsx", "utf8");
  assert.match(source, /Share award card/);
  assert.match(source, /Copy share text/);
  assert.match(source, /awardShareSvg/);
  assert.match(source, /URL\.createObjectURL/);
  assert.match(source, /navigator\.clipboard/);
});
