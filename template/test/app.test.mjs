import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./open.mjs";
import { pages } from "./pages.mjs";

const DIST = new URL("../app/dist", import.meta.url).pathname;
// The site's own rules. Copy the real header, so you find out here if it blocks anything.
const headers = { "content-security-policy": "default-src 'none'" };

test("draws the page, and remembers the text size", async (t) => {
  const b = await open(DIST, { pages, headers, after: (close) => t.after(close) });
  assert.equal(await b.visit("https://example.com/"), "on");
  assert.equal(await b.ui("h1").textContent(), "Example Domain");
  await b.ui("button").first().click();
  await b.ui(".page.big").waitFor();
  await b.page.reload();
  await b.settled();
  assert.equal(await b.ui(".page.big").count(), 1);
});
