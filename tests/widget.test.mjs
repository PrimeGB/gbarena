import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildEmbedSnippet,
  buildLadderWidgetUrl,
  buildResultsWidgetUrl,
  buildTeamWidgetUrl,
  formatWinRate,
  parseLadderWidgetParams,
  sanitizeTeamId,
  sanitizeWidgetParam,
} from "../lib/widget.ts";

test("sanitizeWidgetParam accepts slug values and rejects junk", () => {
  assert.equal(sanitizeWidgetParam("black-ops-6", "fallback"), "black-ops-6");
  assert.equal(sanitizeWidgetParam("Black-Ops-6", "fallback"), "black-ops-6");
  assert.equal(sanitizeWidgetParam("bad value!", "fallback"), "fallback");
  assert.equal(sanitizeWidgetParam("../../etc", "fallback"), "fallback");
  assert.equal(sanitizeWidgetParam(null, "fallback"), "fallback");
  assert.equal(sanitizeWidgetParam("", "fallback"), "fallback");
});

test("parseLadderWidgetParams applies verified defaults", () => {
  assert.deepEqual(parseLadderWidgetParams({}), {
    category: "call-of-duty",
    game: "black-ops-6",
    ladder: "team",
  });
  assert.deepEqual(
    parseLadderWidgetParams({ category: "battlefield", game: "battlefield-6", ladder: "singles" }),
    { category: "battlefield", game: "battlefield-6", ladder: "singles" },
  );
});

test("widget urls and embed snippet are well-formed", () => {
  const params = parseLadderWidgetParams({ game: "modern-warfare-iii" });
  const url = buildLadderWidgetUrl("https://gamebattles.app/", params);
  assert.equal(
    url,
    "https://gamebattles.app/widget/ladder?category=call-of-duty&game=modern-warfare-iii&ladder=team",
  );
  const snippet = buildEmbedSnippet("https://gamebattles.app", params);
  assert.match(snippet, /^<iframe src="https:\/\/gamebattles\.app\/widget\/ladder\?/);
  assert.match(snippet, /&amp;game=modern-warfare-iii/);
  assert.match(snippet, /sandbox="allow-scripts allow-same-origin"/);
  assert.match(snippet, /title="GameBattles ladder rankings"><\/iframe>$/);
});

test("team id sanitization accepts UUIDs only", () => {
  assert.equal(sanitizeTeamId("123E4567-E89B-12D3-A456-426614174000"), "123e4567-e89b-12d3-a456-426614174000");
  assert.equal(sanitizeTeamId("../../../etc"), null);
  assert.equal(sanitizeTeamId(""), null);
  assert.equal(sanitizeTeamId(null), null);
  assert.equal(
    buildTeamWidgetUrl("https://gamebattles.app/", "123e4567-e89b-12d3-a456-426614174000"),
    "https://gamebattles.app/widget/team?team=123e4567-e89b-12d3-a456-426614174000",
  );
  assert.equal(buildResultsWidgetUrl("https://gamebattles.app/"), "https://gamebattles.app/widget/results");
});

test("formatWinRate handles zero and normal records", () => {
  assert.equal(formatWinRate(0, 0), "—");
  assert.equal(formatWinRate(24, 9), "72.7%");
  assert.equal(formatWinRate(1, 1), "50.0%");
});
