import { AI_SYSTEM_PROMPT, buildAiSystemPrompt } from "../lib/aiPrompt.ts";

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name} -> ${error instanceof Error ? error.message : "error"}`);
  }
};

check("simple questions get a short direct answer", () => {
  if (!AI_SYSTEM_PROMPT.includes("A simple question gets one or two short sentences")) throw new Error("simple-answer rule missing");
  if (!AI_SYSTEM_PROMPT.includes("Answer first")) throw new Error("answer-first rule missing");
});
check("general GameBattles questions stay on the product", () => {
  if (!AI_SYSTEM_PROMPT.includes("GameBattles development partner")) throw new Error("product identity missing");
});
check("technical questions get enough detail", () => {
  if (!AI_SYSTEM_PROMPT.includes("A technical question gets enough detail to be useful")) throw new Error("technical-detail rule missing");
});
check("explicit list requests are allowed", () => {
  if (!AI_SYSTEM_PROMPT.includes("Follow explicit user formatting instructions")) throw new Error("explicit-format rule missing");
});
check("complex tasks get structure without option dumps", () => {
  if (!AI_SYSTEM_PROMPT.includes("A complex task gets a structured, thorough response")) throw new Error("complex-task rule missing");
  if (!AI_SYSTEM_PROMPT.includes("Do not open with menus")) throw new Error("menu guard missing");
});
check("assistant voice stays natural and progress remains truthful", () => {
  if (!AI_SYSTEM_PROMPT.includes("Sound natural, warm and confident rather than canned or robotic")) throw new Error("natural voice rule missing");
  if (!AI_SYSTEM_PROMPT.includes("do not add decorative symbols to every sentence")) throw new Error("symbol usage rule missing");
});
check("Discord guidance uses routine tools but stays truthful about unavailable Gateway events", () => {
  if (!AI_SYSTEM_PROMPT.includes("publish requested announcements directly when approval is none")) throw new Error("routine Discord operation rule missing");
  if (!AI_SYSTEM_PROMPT.includes("do not claim it reads unmentioned guild messages or member-join events")) throw new Error("Gateway capability boundary missing");
});
check("project context is delimited as data", () => {
  const prompt = buildAiSystemPrompt("ref", "ctx");
  if (!prompt.includes("<gb_project>")) throw new Error("project context delimiter missing");
  if (!prompt.includes("<gb_reference>")) throw new Error("reference delimiter missing");
});

if (failures > 0) {
  console.error(`\n${failures} prompt check(s) failed.`);
  process.exit(1);
}
console.log("\nPrompt checks passed.");