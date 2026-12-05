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

test("the core paints every visible frame and its grid paths stay smooth across flow cycles", () => {
  const names = ["window", "document", "performance", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"];
  const original = Object.fromEntries(names.map((name) => [name, globalThis[name]]));
  const frames = new Map();
  const effects = [];
  const gradient = { addColorStop() {} };
  let nextFrame = 0;
  let endpoint;
  let paths = [];
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    moveTo: (x, y) => { endpoint = [x, y]; },
    lineTo: (x, y) => { endpoint = [x, y]; },
    stroke: () => { paths.push(endpoint); },
  }, { get: (target, key) => key in target ? target[key] : () => {} });
  const canvas = { getContext: () => context, getBoundingClientRect: () => ({ width: 600, height: 500 }) };
  try {
    globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), devicePixelRatio: 1 };
    globalThis.document = { hidden: false };
    globalThis.performance = { now: () => 0 };
    globalThis.requestAnimationFrame = (callback) => { frames.set(++nextFrame, callback); return nextFrame; };
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb(); } disconnect() {} };
    const code = ts.transpileModule(readFileSync("app/staff/gb-ai/AiCore.tsx", "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports = {};
    let ref = 0;
    new Function("require", "exports", code)((name) => {
      if (name === "react") return { useRef: (value) => ({ current: ref++ === 0 ? canvas : value }), useEffect: (cb) => effects.push(cb) };
      if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null };
      throw new Error(`Unexpected import ${name}`);
    }, exports);
    exports.default({ thinking: false });
    const cleanup = effects.map((effect) => effect()).filter(Boolean);
    const tick = (time) => {
      paths = [];
      const [id, callback] = frames.entries().next().value;
      frames.delete(id);
      callback(time);
      assert.ok(paths.length > 33, "each visible frame should be painted");
      return paths[33];
    };
    for (let frame = 1; frame <= 8; frame++) tick(frame * 16);
    let before;
    let after;
    for (let frame = 1; frame <= 154; frame++) {
      const point = tick(128 + frame * 40);
      if (frame === 153) before = point;
      if (frame === 154) after = point;
    }
    assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) < 5, "grid paths should not jump when flow wraps");
    cleanup.forEach((dispose) => dispose());
  } finally {
    for (const name of names) {
      if (original[name] === undefined) delete globalThis[name];
      else globalThis[name] = original[name];
    }
  }
});

test("the RGB core runs even when reduced motion is enabled", () => {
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
    for (const reduced of [false, true]) {
      media.matches = reduced;
      const effects = [];
      let ref = 0;
      const exports = {};
      new Function("require", "exports", code)((name) => {
        if (name === "react") return { useRef: (value) => ({ current: ref++ === 0 ? canvas : value }), useEffect: (cb) => effects.push(cb) };
        if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null };
        throw new Error(`Unexpected import ${name}`);
      }, exports);
      exports.default({ thinking: false });
      const cleanup = effects.map((effect) => effect()).filter(Boolean);
      assert.equal(frames.size, 1);
      cleanup.forEach((dispose) => dispose());
      assert.equal(frames.size, 0);
    }
    const css = readFileSync("app/staff/gb-ai/gb-ai.css", "utf8");
    const reducedMotionRules = [...css.matchAll(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
      .map((match) => match[1]).join("\n");
    assert.doesNotMatch(reducedMotionRules, /\.gai-fluid-core|\.gai-plate-pulse/);
  } finally {
    for (const name of names) {
      if (original[name] === undefined) delete globalThis[name];
      else globalThis[name] = original[name];
    }
  }
});
