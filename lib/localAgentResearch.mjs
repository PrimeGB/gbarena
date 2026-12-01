export const RESEARCH_SOURCES = Object.freeze([
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Status",
  "https://supabase.com/docs/reference/javascript/select",
  "https://nextjs.org/docs/app/building-your-application/routing/route-handlers",
]);

const CATEGORIES = Object.freeze({
  correctness: "correctness",
  "error-handling": "error handling",
  performance: "performance",
  testing: "test coverage",
  documentation: "documentation",
});

/** @param {unknown} value */
export function researchProposal(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = /** @type {Record<string, unknown>} */ (value);
  if (typeof row.category !== "string" || !Object.hasOwn(CATEGORIES, row.category) ||
      typeof row.path !== "string" || row.path.length > 240 ||
      !/^[A-Za-z0-9_()[\]@./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|sql|md)$/.test(row.path) ||
      row.path.split("/").some(part => !part || part === ".." || part.startsWith(".")) ||
      typeof row.line !== "number" || !Number.isSafeInteger(row.line) || row.line < 1 ||
      typeof row.source !== "string" || !RESEARCH_SOURCES.includes(row.source)) return null;
  return { category: row.category, path: row.path, line: row.line, source: row.source };
}

/** @param {NonNullable<ReturnType<typeof researchProposal>>} proposal */
export function researchFinding(proposal) {
  return `Unverified proposal: review ${CATEGORIES[/** @type {keyof typeof CATEGORIES} */ (proposal.category)]} at ${proposal.path}:${proposal.line}. Reference: ${proposal.source}. Founder approval required before changes.`;
}
