// What the library promises, in a real Chrome, on a page with strict security rules.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { chromium } from "playwright-core";
import { chrome, open } from "./open.mjs";

const DIST = new URL("sample/dist", import.meta.url).pathname;
const URL_ = "https://example.com/post";
const PAGE = `<body><h1>Tea &amp; more</h1>
  <a id="1_like" href="like">like</a>
  <form action="/sent" method="post"><input type="hidden" name="key" value="abc"><textarea name="text"></textarea></form>
  <div class="part">One <b>bold</b> <a href="https://example.org/?a=1&amp;b=2">link</a></div>
  <div class="part"><img src="x" onerror="window.stolen = 1"><a href="javascript:window.stolen = 1">click me</a><script>window.stolen = 1</script>Careful.</div>
  ${Array.from({ length: 6 }, (_, k) => `<div class="part">Part ${k}</div>`).join("")}
  <script>window.likes = 0; document.addEventListener("click", (e) => { if (e.target.id === "1_like") { e.preventDefault(); likes++; } });</script></body>`;
// 'unsafe-inline' is for the made-up page's own script. WebAssembly stays forbidden.
const headers = { "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; frame-src 'self'" };
const sample = (t, { pages, ...options } = {}) => open(DIST, { headers, after: (close) => t.after(close), ...options, pages: { [URL_]: PAGE, ...pages } });
const [LIGHT, DARK] = ["rgb(255, 255, 255)", "rgb(17, 17, 17)"];
const back = (page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const turned = (page, to) => page.waitForFunction((to) => document.documentElement.dataset.ext === to, to);
const original = (b) => b.page.evaluate(() => getComputedStyle(document.body).display !== "none" && !document.querySelector("ext-ui"));
const top = (locator) => locator.evaluate((el) => Math.abs(Math.round(el.getBoundingClientRect().top)));

// Each test has a browser of its own, so they can share the wait.
describe("the library", { concurrency: 4 }, () => {
  test("draws over the original, which never shows", async (t) => {
    const b = await sample(t);
    await b.page.addInitScript(() => {
      window.flashes = 0;
      const look = () => {
        if (document.body && getComputedStyle(document.body).display !== "none") window.flashes++;
        requestAnimationFrame(look);
      };
      look();
    });
    assert.equal(await b.visit(URL_), "on");
    assert.equal(await b.ui("h1").textContent(), "Tea & more");
    assert.equal(await b.ui(".part").count(), 8);
    assert.equal(await b.ui("#p0 b").textContent(), "bold");
    assert.equal(await b.ui("#p0 a").getAttribute("href"), "https://example.org/?a=1&b=2");
    assert.equal(await b.page.evaluate(() => window.flashes), 0);
  });

  test("nothing drawn from the page can run", async (t) => {
    const b = await sample(t);
    await b.visit(URL_);
    assert.equal(await b.ui("#p1").textContent(), "click meCareful.");
    assert.equal(await b.ui("#p1 :is(a, img, script)").count(), 0);
  });

  test("clicks and sends forms on the original", async (t) => {
    let sent;
    const b = await sample(t, { pages: { "https://example.com/sent": (request) => { sent = request.postData(); return "ok"; } } });
    await b.visit(URL_);
    await b.ui("#like").click();
    await b.page.waitForFunction(() => window.likes === 1);
    await b.ui("#send").click();
    await b.page.waitForURL("**/sent");
    assert.deepEqual(Object.fromEntries(new URLSearchParams(sent)), { key: "abc", text: "Two lines & a sign\r\nwith = in it" });
  });

  test("saves things, and brings its fonts", async (t) => {
    const b = await sample(t);
    await b.visit(URL_);
    assert.equal(await b.page.evaluate(() => {
      const text = document.createElement("canvas").getContext("2d");
      text.font = "20px Test";
      return Math.round(text.measureText("four").width);
    }), 80); // Every letter of the font is as wide as it's tall.
    await b.ui("#fold").click();
    await b.ui(".part").first().waitFor({ state: "detached" });
    await b.page.reload();
    await b.settled();
    assert.equal(await b.ui(".part").count(), 0);
  });

  test("the theme is the system's until the reader picks one, for every page at once", async (t) => {
    const b = await sample(t, { dark: true });
    await b.visit(URL_);
    assert.equal(await back(b.page), DARK);
    await b.page.emulateMedia({ colorScheme: "light" });
    await b.page.waitForFunction((light) => getComputedStyle(document.documentElement).backgroundColor === light, LIGHT);

    const other = await b.page.context().newPage();
    await other.goto(URL_);
    await other.waitForFunction(() => document.documentElement.dataset.ext === "on");
    await b.ui("#theme").click();
    for (const page of [b.page, other]) {
      await page.waitForFunction((dark) => getComputedStyle(document.documentElement).backgroundColor === dark, DARK);
      assert.equal(await page.locator("ext-ui .page").evaluate((el) => getComputedStyle(el).backgroundColor), DARK);
    }

    // The next page is dark from its first moment.
    await b.page.addInitScript(() => {
      window.backs = [];
      const look = () => { backs.push(getComputedStyle(document.documentElement).backgroundColor); requestAnimationFrame(look); };
      requestAnimationFrame(look);
    });
    await b.page.reload();
    await b.settled();
    assert.deepEqual(await b.page.evaluate(() => [...new Set(window.backs)]), [DARK]);
    assert.equal(await b.page.locator("ext-ui").getAttribute("data-theme"), "dark");
  });

  test("the icon in the corner switches to the original and back, without loading the page again", async (t) => {
    const b = await sample(t);
    await b.visit(URL_);
    await b.page.evaluate(() => { window.alive = true; });
    const corner = b.page.locator("ext-switch button");
    const place = () => corner.evaluate((el) => {
      const { top, right } = el.getBoundingClientRect();
      return [top, document.documentElement.clientWidth - right];
    });
    assert.deepEqual(await place(), [10, 12]);
    assert.equal(await corner.getAttribute("title"), "Show the original page");
    await corner.click();
    await turned(b.page, "off");
    assert.ok(await original(b));
    assert.equal(await back(b.page), "rgba(0, 0, 0, 0)");
    assert.equal(await corner.getAttribute("title"), "Turn Sample on");
    assert.match(await corner.locator("img").getAttribute("src"), /icon-off\.png$/);
    assert.deepEqual(await place(), [10, 12]);
    await b.page.setViewportSize({ width: 500, height: 800 }); // Out of the way of the site's own bar.
    assert.deepEqual(await place(), [754, 12]);
    await b.page.setViewportSize({ width: 1200, height: 800 });

    await b.page.reload(); // Off stays off.
    await turned(b.page, "off");
    await b.page.evaluate(() => { window.alive = true; });
    await corner.click();
    await turned(b.page, "on");
    assert.equal(await b.ui(".part").count(), 8);
    await b.ui("#fold").click();
    await b.ui(".part").first().waitFor({ state: "detached" });
    assert.ok(await b.page.evaluate(() => window.alive));
  });

  test("the button in the browser switches every page", async (t) => {
    const b = await sample(t);
    await b.visit(URL_);
    const other = await b.page.context().newPage();
    await other.goto(URL_);
    const [worker] = b.page.context().serviceWorkers();
    const press = () => worker.evaluate(() => chrome.action.onClicked.dispatch({}));
    const title = () => worker.evaluate(() => chrome.action.getTitle({}));
    await turned(other, "on");
    await press();
    for (const page of [b.page, other]) await turned(page, "off");
    assert.equal(await title(), "Sample is off. Click to turn it on.");
    await press();
    for (const page of [b.page, other]) await turned(page, "on");
    assert.equal(await title(), "Sample is on. Click for the original page.");
  });

  test("goes to #links, the next part, and back to where you were", async (t) => {
    const b = await sample(t);
    await b.visit(`${URL_}#p2`);
    assert.equal(await top(b.ui("#p2")), 0);
    await b.ui("#next").evaluate((el) => el.click());
    await b.page.waitForFunction(() => Math.abs(document.querySelector("ext-ui").shadowRoot.getElementById("p3").getBoundingClientRect().top) < 1);
    const before = await b.page.evaluate(() => scrollY);
    await b.page.reload();
    await b.settled();
    assert.equal(await b.page.evaluate(() => scrollY), before);
  });

  test("an address with a stray % still works", async (t) => {
    const b = await sample(t);
    assert.equal(await b.visit(`${URL_}#%`), "on");
    await b.ui("#fold").click();
    await b.ui(".part").first().waitFor({ state: "detached" });
  });

  test("the back button returns to the page as you left it, still working", async (t) => {
    const link = "https://example.org/?a=1&b=2";
    const b = await sample(t, { pages: { [link]: "<p>The article</p>" } });
    await b.visit(URL_);
    await b.page.evaluate(() => { window.alive = true; });
    await b.ui("#theme").click();
    await b.page.waitForFunction((dark) => getComputedStyle(document.documentElement).backgroundColor === dark, DARK);
    await b.ui("#p0 a").click();
    await b.page.waitForURL(link);
    await b.page.goBack({ waitUntil: "commit" });
    await b.page.waitForFunction(() => window.alive);
    assert.equal(await back(b.page), DARK);
    await b.ui("#fold").click();
    await b.ui(".part").first().waitFor({ state: "detached" });
    assert.equal(await back(b.page), DARK);
  });

  test("the original comes back when asked, on pages it doesn't know, and when Blood breaks", async (t) => {
    const other = "https://example.com/other";
    const b = await sample(t, { pages: { [other]: "<body><p>No heading</p></body>" } });
    await b.visit(URL_);
    await b.ui("#original").click();
    await turned(b.page, "off");
    assert.ok(await original(b));
    await b.page.locator("ext-switch button").click();
    await turned(b.page, "on");
    assert.equal(await b.visit(other), "off");
    assert.ok(await original(b));
    assert.ok(!(await b.page.locator("ext-switch button").isVisible()));

    const broken = await sample(t, { change: (dir) => writeFileSync(join(dir, "app.wasm"), "not wasm") });
    assert.equal(await broken.visit(URL_), "off");
    assert.ok(await original(broken));
    assert.ok(broken.said.some((line) => line.includes("showing the original page")));
  });

  test("two of them on one page draw it once", async (t) => {
    const place = mkdtempSync(join(tmpdir(), "blood-ext-twice-"));
    const both = ["one", "two"].map((name) => join(place, name));
    for (const dir of both) cpSync(DIST, dir, { recursive: true });
    const browser = await chromium.launchPersistentContext(join(place, "profile"), {
      executablePath: chrome,
      channel: chrome ? undefined : "chromium",
      headless: false,
      args: ["--headless=new", `--disable-extensions-except=${both}`, `--load-extension=${both}`],
    });
    t.after(async () => { await browser.close(); rmSync(place, { recursive: true, force: true }); });
    await browser.route(/^https?:/, (route) => route.fulfill({ body: PAGE, contentType: "text/html" }));
    const page = await browser.newPage();
    const said = [];
    page.on("console", (m) => said.push(m.text()));
    await page.goto(URL_);
    await page.waitForFunction(() => document.documentElement.dataset.ext === "on");
    assert.ok(said.some((line) => line.includes("another extension is already drawing")), said.join("\n"));
    assert.equal(await page.locator("ext-ui").count(), 1);
  });
});
