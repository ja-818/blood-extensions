# Working on blood-extensions

`template/AGENTS.md` is the guide for building an extension. This is about the library itself.

- `ext/` is the library: `doc.blood` reads the page, `draw.blood` shows pieces of it, `act.blood` acts on the original, `host.blood` runs the extension, and `js/` is all the JavaScript there is. `page.js` runs in the page, `engine.js` in the hidden frame with Blood, and `button.js` behind the browser's button.
- `tool/` is `blood-ext`. `template/` is what `blood-ext new` copies, with `starter` turned into the name, plus `ext/` (with its license) and `test/open.mjs`.
- `install.sh` is `blood-ext install` and `remove`, and what people without Blood run with `curl`. Plain `sh`, so it works with dash and busybox. It only takes the exact manifest `tool/project.blood` writes: change both together.
- `test/sample` is an extension that uses everything the library has, for the browser tests.
- [BloodNews](https://github.com/ja-818/bloodnews), the extension the library was made for, has a repository of its own, with its own copy of `ext/` and `test/open.mjs`. After changing those here, copy them there and run its checks too.

## Rules

- Add to the library only what an extension needs today.
- If anything fails, the original page must come back. Never leave a blank one.
- `page.js` handles only the blood-web commands someone uses. The rest warn.
- blood-web is pinned to one commit in every `package.blood`. When moving it, change them all, copy its `js/blood-dom.min.js` to `ext/js/blood-dom.js` under the same first line, and run every check.
- Test pages and screenshots use made-up content only, never real people's.
- Nothing gets published, pushed or uploaded unless the person you work for says so.

## Checks

```sh
blood check && blood lint && blood test
./blood-ext build test/sample && npm test
```
