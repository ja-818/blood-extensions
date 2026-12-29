// install.sh, with a made-up GitHub and a folder instead of the real system.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

const ROOT = new URL("..", import.meta.url).pathname;
const DIST = join(ROOT, "test/sample/dist");
const FROM = "someone/reader";
const LISTS = ["usr/share/google-chrome/extensions", "usr/share/chromium/extensions"];

/** A computer of its own, and a GitHub whose latest release is whatever `release` was last given. */
async function computer(t) {
  const place = mkdtempSync(join(tmpdir(), "blood-ext-install-"));
  t.after(() => rmSync(place, { recursive: true, force: true }));
  const home = join(place, "home");
  const system = join(place, "system");
  mkdirSync(home);
  const zip = join(place, "release.zip");
  const github = createServer((request, answer) => {
    if (request.url === "/reader.zip") return answer.end(readFileSync(zip));
    if (request.url !== `/repos/${FROM}/releases/latest`) return answer.writeHead(404).end();
    answer.end(JSON.stringify({ assets: [{ browser_download_url: `http://${request.headers.host}/notes.txt` }, { browser_download_url: `http://${request.headers.host}/reader.zip` }] }));
  }).listen(0, "127.0.0.1");
  await new Promise((done) => github.once("listening", done));
  t.after(() => github.close());
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: "", BLOOD_EXT_SYSTEM: system, GITHUB_API_URL: `http://127.0.0.1:${github.address().port}` };
  const exec = (program, args, more = {}) => new Promise((done) => {
    execFile(program, args, { cwd: place, env: { ...env, ...more } }, (error, stdout, stderr) => done({ ok: !error, said: stdout + stderr }));
  });
  return {
    home,
    zip,
    /** Zips the sample, after `change(dir, manifest => manifest)`. */
    async release(change = () => {}) {
      const dir = mkdtempSync(join(place, "files-"));
      cpSync(DIST, dir, { recursive: true });
      change(dir, (edit) => writeFileSync(join(dir, "manifest.json"), edit(readFileSync(join(dir, "manifest.json"), "utf8"))));
      rmSync(zip, { force: true });
      const made = await exec("sh", ["-c", `cd "${dir}" && zip -qry "${zip}" . || bsdtar --format zip -cf "${zip}" *`]);
      assert.ok(made.ok, made.said);
    },
    ext: (...args) => exec(join(ROOT, "blood-ext"), args),
    /** As `curl ... | sh`, by someone who types `answer`. */
    typing: (answer, ...args) => exec("sh", ["-c", `echo ${answer} | script -qec "sh -s -- ${args.join(" ")} <${ROOT}install.sh" /dev/null`]),
    /** On a computer without a browser we know. */
    without: (...args) => {
      const bin = join(place, "bin");
      if (!existsSync(bin)) {
        mkdirSync(bin);
        for (const dir of ["/usr/bin", "/bin"]) for (const it of readdirSync(dir)) if (!/chrom/.test(it) && !existsSync(join(bin, it))) try { symlinkSync(join(dir, it), join(bin, it)); } catch { /* A broken link. */ }
      }
      return exec(join(ROOT, "blood-ext"), args, { PATH: bin });
    },
    /** The notes for the browsers: `{ id, external_crx, external_version }`. */
    notes: () => LISTS.flatMap((list) => {
      const dir = join(system, list);
      return existsSync(dir) ? readdirSync(dir).map((file) => ({ id: file.replace(".json", ""), ...JSON.parse(readFileSync(join(dir, file), "utf8")) })) : [];
    }),
  };
}
const newer = (_, manifest) => manifest((text) => text.replace('"version": "0.1.0"', '"version": "0.2.0"'));

describe("install", { concurrency: 4, skip: process.platform !== "linux" && "the browser's folders are only on Linux" }, () => {
  test("installs from GitHub, updates in place, and removes everything", async (t) => {
    const c = await computer(t);
    await c.release();
    const first = await c.ext("install", FROM, "--yes");
    assert.ok(first.ok, first.said);
    assert.match(first.said, /Sample 0\.1\.0, from github\.com\/someone\/reader/);
    assert.match(first.said, /what you see on:\n {2}- example\.com\n/);
    assert.match(first.said, /blood-ext remove sample/);
    const [note] = c.notes();
    assert.equal(note.external_version, "0.1.0");
    assert.equal(readFileSync(note.external_crx).subarray(0, 4).toString(), "Cr24");
    // Chrome makes the id from the key, and ignores the note when they don't match.
    const key = createPublicKey(readFileSync(join(c.home, ".local/share/blood-ext/sample/key.pem"))).export({ type: "spki", format: "der" });
    const id = createHash("sha256").update(key).digest("hex").slice(0, 32).replace(/./g, (x) => String.fromCharCode(97 + parseInt(x, 16)));
    assert.equal(note.id, id);

    await c.release(newer);
    const second = await c.ext("install", `https://github.com/${FROM}`, "-y");
    assert.ok(second.ok, second.said);
    assert.match(second.said, /It replaces Sample 0\.1\.0, from github\.com\/someone\/reader/);
    assert.deepEqual([...new Set(c.notes().map((it) => `${it.id} ${it.external_version}`))], [`${id} 0.2.0`]);

    assert.match((await c.ext("remove", "something")).said, /isn't installed\.\n {2}- sample/);
    const gone = await c.ext("remove", "Sample");
    assert.ok(gone.ok, gone.said);
    assert.deepEqual(c.notes(), []);
    assert.ok(!existsSync(note.external_crx));
    assert.deepEqual(readdirSync(join(c.home, ".local/share/blood-ext")), []);
  });

  test("asks first, and only a yes installs", async (t) => {
    const c = await computer(t);
    await c.release();
    assert.match((await c.typing("n", "install", FROM)).said, /Install it in .*\[y\/N\].*Nothing was installed/s);
    assert.match((await c.typing("", "install", FROM)).said, /Nothing was installed/);
    assert.deepEqual(c.notes(), []);
    const yes = await c.typing("y", "install", FROM);
    assert.match(yes.said, /Installed.*sh -s -- remove sample/s);
    assert.ok(c.notes().length > 0);
  });

  test("refuses anything that could do more than it says", async (t) => {
    const c = await computer(t);
    const tricks = {
      "another permission": (_, m) => m((x) => x.replace('"storage"\n', '"storage",\n    "cookies"\n')),
      "a second list of sites": (_, m) => m((x) => x.replace('  "content_security_policy"', '  "host_permissions": ["<all_urls>"],\n  "content_security_policy"')),
      "the same name twice": (_, m) => m((x) => x.replace(/\n}\s*$/, ',\n  "permissions": ["tabs"]\n}')),
      "more hidden in a value": (_, m) => m((x) => x.replace('"name": "Sample"', '"name": "Sample", "permissions": ["tabs"], "short_name": "x"')),
      "another background script": (_, m) => m((x) => x.replace('"button.js"', '"other.js"')),
      "another file for the page": (_, m) => m((x) => x.replace('"Test.woff2"', '"Test.woff2",\n        "other.html"')),
      "words that move the cursor": (_, m) => m((x) => x.replace("Uses everything", "\u001b[2JUses everything")),
      "a link to a private file": (dir) => { rmSync(join(dir, "icon.png")); symlinkSync("/etc/hostname", join(dir, "icon.png")); },
      "no manifest": (dir) => rmSync(join(dir, "manifest.json")),
    };
    for (const [trick, change] of Object.entries(tricks)) {
      await c.release(change);
      const { ok, said } = await c.ext("install", FROM, "--yes");
      assert.ok(!ok, trick);
      assert.match(said, /isn't an extension made with blood-ext pack/, trick);
    }
    assert.match((await c.ext("install", "nobody/nothing", "--yes")).said, /Couldn't find a release/);
    assert.match((await c.ext("install", "../reader", "--yes")).said, /can't install/);
    assert.match((await c.ext("install")).said, /install OWNER\/REPO/);
    assert.deepEqual(c.notes(), []);

    await c.release((_, m) => m((x) => x.replace('"https://example.com/*"', '"*://*/*"')));
    assert.match((await c.ext("install", c.zip, "--yes")).said, /- every site you visit\n/);
  });

  test("leaves a folder to load when there's no browser it knows", async (t) => {
    const c = await computer(t);
    await c.release();
    const folder = join(c.home, "chrome-extensions/sample");
    mkdirSync(folder, { recursive: true });
    assert.match((await c.without("install", FROM, "--yes")).said, /already something in/);
    rmSync(folder, { recursive: true });
    const first = await c.without("install", FROM, "--yes");
    assert.ok(first.ok, first.said);
    assert.match(first.said, /Load unpacked and pick that folder/);
    await c.release(newer);
    assert.match((await c.without("install", FROM, "--yes")).said, /Updated\. In chrome:\/\/extensions/);
    assert.match(readFileSync(join(folder, "manifest.json"), "utf8"), /"0\.2\.0"/);
    assert.deepEqual(c.notes(), []);
    assert.ok((await c.without("remove", "sample")).ok);
    assert.ok(!existsSync(folder));
  });
});
