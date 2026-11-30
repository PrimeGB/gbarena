import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

test("RGB streaks keep the same phase speed as their paths change over time", () => {
  const code = ts.transpileModule(readFileSync("app/staff/gb-ai/AiCore.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)((name) => {
    if (name === "react" || name === "react/jsx-runtime") return {};
    throw new Error(`Unexpected import ${name}`);
  }, exports);
  const { rgbStreakDistance } = exports;
  assert.equal(rgbStreakDistance(1, 0, 1000, 1000), 100);
  for (const time of [1, 101, 1001]) {
    const before = rgbStreakDistance(time, 0, 1000, 1000) / 1000;
    const after = rgbStreakDistance(time + 0.1, 0, 800, 1000) / 800;
    assert.ok(Math.abs(after - before - 0.01) < 1e-10);
  }
});

test("reduced motion pauses the core unless the page-specific override is enabled", () => {
  const names = ["window", "document", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"];
  const original = Object.fromEntries(names.map((name) => [name, globalThis[name]]));
  const frames = new Map();
  const media = { matches: true, addEventListener() {}, removeEventListener() {} };
  const gradient = { addColorStop() {} };
  const context = new Proxy({ createRadialGradient: () => gradient, createLinearGradient: () => gradient }, {
    get: (target, key) => key in target ? target[key] : () => {},
  });
  const canvas = { getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 500 }) };
  let nextFrame = 0;
  try {
    globalThis.window = { matchMedia: () => media, devicePixelRatio: 1 };
    globalThis.document = { hidden: false };
    globalThis.requestAnimationFrame = (callback) => { frames.set(++nextFrame, callback); return nextFrame; };
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb(); } disconnect() {} };

    const code = ts.transpileModule(readFileSync("app/staff/gb-ai/AiCore.tsx", "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    for (const enabled of [false, true]) {
      const effects = [];
      let ref = 0;
      const exports = {};
      new Function("require", "exports", code)((name) => {
        if (name === "react") return { useRef: (value) => ({ current: ref++ === 0 ? canvas : value }), useEffect: (cb) => effects.push(cb) };
        if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null };
        throw new Error(`Unexpected import ${name}`);
      }, exports);
      exports.default({ thinking: false, motionOverride: enabled });
      const cleanup = effects.map((effect) => effect()).filter(Boolean);
      assert.equal(frames.size, enabled ? 1 : 0);
      cleanup.forEach((dispose) => dispose());
      assert.equal(frames.size, 0);
    }
  } finally {
    for (const name of names) {
      if (original[name] === undefined) delete globalThis[name];
      else globalThis[name] = original[name];
    }
  }
});
