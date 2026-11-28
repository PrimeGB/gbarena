import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { test } from "node:test";

test("link checker follows relative links and reports broken destinations", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/") {
      response.end('<a href="/valid">Valid</a><a href="missing">Missing</a><a href="/api/skip">API</a>');
    } else {
      response.statusCode = request.url === "/valid" ? 200 : 404;
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const child = spawn(process.execPath, ["scripts/check-links.mjs", url]);
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    const code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    assert.equal(code, 1, output);
    assert.match(output, /Checked 3 page\(s\)/);
    assert.match(output, /\[404\].*\/missing/);
    assert.doesNotMatch(output, /\/api\/skip/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
