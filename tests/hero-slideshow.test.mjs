import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync("lib/heroSlides.ts", "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exports = {};
new Function("exports", compiled)(exports);

test("rotation preserves images and includes each remaining new promotion once", () => {
  const images = Array.from({ length: 9 }, (_, index) => `image-${index}`);
  const slides = exports.buildHeroRotation(images);
  assert.deepEqual(slides.filter((slide) => slide.kind === "image").map((slide) => slide.src), images);
  for (const kind of exports.NEW_PROMO_KINDS) {
    assert.equal(slides.filter((slide) => slide.kind === kind).length, kind === "affiliate-community" ? 0 : 1);
    assert.ok(exports.NEW_PROMOS[kind].href);
  }
});

test("requested slides are removed without moving the remaining image slides", () => {
  const slides = exports.buildHeroRotation(exports.CURATED_SLIDES);
  assert.equal(slides.length, 21);
  assert.equal(slides[7].kind, "image");
  assert.equal(slides[14].kind, "image");
  assert.equal(slides.some((slide) => slide.kind === "affiliate-community" || slide.kind === "invite"), false);
  assert.equal(slides.some((slide) => slide.kind === "image" && slide.src.includes("2933620")), false);
});

test("manual and automatic navigation skip failed images in both directions", () => {
  const slides = [{ kind: "rivalry" }, { kind: "image", src: "broken" }, { kind: "friends" }, { kind: "image", src: "loaded" }];
  const loaded = new Set(["loaded"]);
  assert.equal(exports.nextHeroSlideIndex(slides, 0, loaded), 2);
  assert.equal(exports.nextHeroSlideIndex(slides, 2, loaded, -1), 0);
  assert.equal(exports.nextHeroSlideIndex(slides, 0, loaded, -1), 3);
});

test("the two community updates are present in both promo rotations", () => {
  const slides = exports.buildHeroRotation([]);
  for (const kind of ["slow-start", "good-things"]) {
    assert.equal(slides.filter((slide) => slide.kind === kind).length, 1);
    assert.ok(exports.NEW_PROMO_KINDS.includes(kind));
    assert.ok(exports.NEW_PROMOS[kind].bannerTitle);
    assert.ok(exports.NEW_PROMOS[kind].bannerText);
  }
});
