import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

test("migration filenames have unique versions", () => {
  const files = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter((name) => name.endsWith(".sql"));
  const versions = new Map();
  for (const file of files) {
    const match = /^(\d{14})_.+\.sql$/.exec(file);
    assert.ok(match, `Invalid migration filename: ${file}`);
    const previous = versions.get(match[1]);
    assert.equal(previous, undefined, `Duplicate migration version: ${previous} and ${file}`);
    versions.set(match[1], file);
  }
});
