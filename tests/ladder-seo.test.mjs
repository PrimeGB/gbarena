import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("ladder pages define unique game and ladder metadata layouts", () => {
  const gameLayout = readFileSync("app/ladders/[platform]/[category]/[game]/layout.tsx", "utf8");
  const ladderLayout = readFileSync("app/ladders/[platform]/[category]/[game]/[ladder]/layout.tsx", "utf8");
  const seo = readFileSync("lib/ladderSeo.ts", "utf8");

  assert.match(gameLayout, /generateMetadata/);
  assert.match(ladderLayout, /generateMetadata/);
  assert.match(seo, /alternates:\s*\{ canonical:/);
  assert.match(seo, /Battlefield 6 1v1 Team Deathmatch/);
  assert.match(seo, /Battlefield 6 Rapid Royal/);
  assert.match(seo, /Battlefield 6 RedSec kill-race/);
});

test("sitemap includes category, game and individual ladder URLs", () => {
  const source = readFileSync("app/sitemap.ts", "utf8");
  assert.match(source, /ladders\/\$\{platform\.value\}\/\$\{category\}/);
  assert.match(source, /\/\$\{game\.value\}/);
  assert.match(source, /\/\$\{ladder\.slug\}\/\$\{page\}/);
});
