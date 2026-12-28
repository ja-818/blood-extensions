// The whole path someone takes with blood-ext, from an empty folder to the zip they publish.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { chrome, open } from "./open.mjs";

const HOME = new URL("..", import.meta.url).pathname;
const TOOL = join(HOME, "blood-ext");
const exec = promisify(execFile);
/** Runs a command and gives back everything it said, whether it worked or not. */
const run = (cwd, program, ...args) =>
  exec(program, args, { cwd }).then(({ stdout, stderr }) => ({ ok: true, said: stdout + stderr }), (error) => ({ ok: false, said: error.stdout + error.stderr }));

/** A new extension in a folder of its own, far from this repository. */
async function start(t, name) {
  const place = mkdtempSync(join(tmpdir(), "blood-ext-new-"));
  t.after(() => rmSync(place, { recursive: true, force: true }));
  const made = await run(place, TOOL, "new", name);
  assert.ok(made.ok, made.said);
  const dir = join(place, name);
  symlinkSync(join(HOME, "node_modules"), join(dir, "node_modules")); // As `npm install` would.
  return { place, dir };
}

// Each test has a browser of its own, so they can share the wait.
describe("blood-ext", { concurrency: 4 }, () => {
  test("from nothing to a zip that runs in Chrome", async (t) => {
    const { place, dir } = await start(t, "my_reader");
    assert.match((await run(place, TOOL, "new", "my_reader")).said, /already something called my_reader/);
    assert.match((await run(place, TOOL, "new", "My Reader")).said, /can't be a name/);
    assert.match((await run(place, TOOL, "build")).said, /No extension in/);

    const built = await run(dir, TOOL, "build");
    assert.ok(built.ok, built.said);
    assert.match(built.said, /Load unpacked/);
    const [logic, browser] = await Promise.all([run(dir, "blood", "test"), run(dir, "npm", "test")]);
    assert.ok(logic.ok, logic.said);
    assert.ok(browser.ok, browser.said);

    assert.match((await run(dir, TOOL, "pack")).said, /Still missing: a screenshot/);
    const shot = await run(dir, "npm", "run", "shots");
    assert.ok(shot.ok, shot.said);
    const packed = await run(dir, TOOL, "pack");
    assert.ok(packed.ok, packed.said);
    assert.doesNotMatch(packed.said, /missing/);
    const answers = readFileSync(join(dir, "app/store/ready/answers.md"), "utf8");
    assert.match(answers, /1 in store\//);
    assert.match(answers, /Why it needs access to example\.com/);

    const unzipped = join(place, "unzipped");
    const zip = join(dir, "app/store/ready/my_reader-0.1.0.zip");
    await exec("python3", ["-I", "-m", "zipfile", "-e", zip, unzipped]);
    assert.ok(!existsSync(join(unzipped, "live.js")));
    const url = "https://example.com/";
    const b = await open(unzipped, { pages: { [url]: "<body><h1>From the zip</h1></body>" }, after: (close) => t.after(close) });
    assert.equal(await b.visit(url), "on");
    assert.equal(await b.ui("h1").textContent(), "From the zip");
  });

  test("says what the store would refuse, before packing", async (t) => {
    const { dir } = await start(t, "not_ready");
    const about = join(dir, "app/extension.json");
    writeFileSync(about, JSON.stringify({ name: "Not ready", version: "1.0-beta", description: "d".repeat(133), matches: ["https://example.com/*"] }));
    const { ok, said } = await run(dir, TOOL, "pack");
    assert.ok(!ok);
    assert.match(said, /has 133/);
    assert.match(said, /The version must look like/);
    assert.ok(!existsSync(join(dir, "app/store/ready")));
  });

  test("run opens the browser, and refreshes it when a file is saved", async (t) => {
    const { place, dir } = await start(t, "live_one");
    const site = createServer((_, answer) => answer.setHeader("content-type", "text/html").end("<body><h1>Live</h1></body>")).listen(0, "127.0.0.1");
    await new Promise((done) => site.once("listening", done));
    t.after(() => site.close());
    const url = `http://127.0.0.1:${site.address().port}/`;
    const about = join(dir, "app/extension.json");
    writeFileSync(about, readFileSync(about, "utf8").replace("https://example.com/*", `${url}*`));

    // The same browser the tool would open, without a window, and with a way in for this test.
    const door = join(place, "door");
    const browser = join(place, "browser");
    writeFileSync(browser, `#!/bin/sh\nexec "${chrome}" --headless=new --remote-debugging-port=0 "$@" 2>"${door}"\n`);
    chmodSync(browser, 0o755);
    const tool = spawn(TOOL, ["run"], { cwd: dir, env: { ...process.env, CHROME: browser }, stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    tool.stderr.on("data", (more) => { said += more; });
    t.after(() => tool.kill());
    const until = async (look, what) => {
      for (let k = 0; k < 300; k++) {
        const found = look();
        if (found) return found;
        await new Promise((next) => setTimeout(next, 100));
      }
      throw new Error(`never saw ${what}. The tool said: ${said}`);
    };

    const [, address] = await until(() => existsSync(door) && readFileSync(door, "utf8").match(/listening on (ws:\S+)/), "the browser");
    const b = await chromium.connectOverCDP(address);
    t.after(() => b.newBrowserCDPSession().then((session) => session.send("Browser.close")).catch(() => {}));
    const page = await until(() => b.contexts()[0].pages().find((p) => p.url() === url), "the page");
    const button = page.locator("ext-ui button").first();
    await button.waitFor();
    assert.equal(await button.textContent(), "Bigger text");

    const app = join(dir, "app/app.blood");
    const code = readFileSync(app, "utf8");
    writeFileSync(app, code.replace('"Bigger text"', "oops("));
    await until(() => said.includes("Still showing the last one"), "the mistake reported");
    assert.equal(await button.textContent(), "Bigger text");
    writeFileSync(app, code.replace('"Bigger text"', '"Make it bigger"'));
    await page.locator("ext-ui button", { hasText: "Make it bigger" }).waitFor();
  });
});
