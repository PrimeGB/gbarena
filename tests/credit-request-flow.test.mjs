import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync("app/components/GetCreditsBox.tsx", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness({ error = null, user = { id: "player" } } = {}) {
  const states = [];
  const calls = [];
  let index = 0;
  const react = {
    useState(initial) {
      const position = index++;
      if (!(position in states)) states[position] = initial;
      return [states[position], (next) => {
        states[position] = typeof next === "function" ? next(states[position]) : next;
      }];
    },
    useRef(initial) { index++; return { current: initial }; },
    useEffect() {},
  };
  const exports = {};
  new Function("require", "exports", compiled)((name) => {
    if (name === "react") return react;
    if (name === "@/lib/useUser") return { useUser: () => ({ user, loading: false }) };
    if (name === "@/lib/supabase") return { supabase: { rpc: async (method, args) => {
      calls.push({ method, args });
      return { error };
    } } };
    if (name === "@/lib/creditPackages") return require("../lib/creditPackages.ts");
    return require(name);
  }, exports);
  return { calls, render() { index = 0; return exports.default(); } };
}

function find(element, predicate) {
  if (!element || typeof element !== "object") return null;
  if (predicate(element)) return element;
  for (const child of [element.props?.children].flat(Infinity)) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return null;
}

test("credit requests require agreement and report success only after the request succeeds", async () => {
  const page = harness();
  find(page.render(), (element) => element.type === "button").props.onClick();
  let view = page.render();
  const submit = () => find(view, (element) => element.type === "button" && element.props.onClick?.name === "sendRequest");
  assert.equal(submit().props.disabled, true);
  await submit().props.onClick();
  assert.deepEqual(page.calls, []);
  const packageLabel = find(view, (element) => element.type === "label" && renderToStaticMarkup(element).includes("25 credits"));
  find(packageLabel, (element) => element.type === "input" && element.props.type === "radio").props.onChange();
  find(view, (element) => element.type === "input" && element.props.type === "checkbox")
    .props.onChange({ target: { checked: true } });
  view = page.render();
  assert.equal(submit().props.disabled, false);
  await submit().props.onClick();
  const selectedPackage = require("../lib/creditPackages.ts").CREDIT_PACKAGES.find((pack) => pack.credits === 25);
  assert.deepEqual(page.calls, [{ method: "gb_request_credits", args: { p_package: selectedPackage.key } }]);
  assert.match(renderToStaticMarkup(page.render()), /Request Sent/);
});

test("credit request failures are displayed without a success confirmation", async () => {
  const page = harness({ error: { message: "Request failed" } });
  find(page.render(), (element) => element.type === "button").props.onClick();
  let view = page.render();
  find(view, (element) => element.type === "input" && element.props.type === "checkbox")
    .props.onChange({ target: { checked: true } });
  view = page.render();
  await find(view, (element) => element.type === "button" && element.props.onClick?.name === "sendRequest").props.onClick();
  const markup = renderToStaticMarkup(page.render());
  assert.match(markup, /Request failed/);
  assert.doesNotMatch(markup, /Request Sent/);
});

test("visitors are prompted to sign in and cannot submit a credit request", () => {
  const page = harness({ user: null });
  find(page.render(), (element) => element.type === "button").props.onClick();
  const view = page.render();
  assert.match(renderToStaticMarkup(view), /Sign in/);
  assert.equal(find(view, (element) => element.type === "button" && element.props.onClick?.name === "sendRequest"), null);
  assert.deepEqual(page.calls, []);
});
