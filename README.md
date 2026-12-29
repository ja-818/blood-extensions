# blood-extensions

Make a Chrome extension in [Blood](https://blood-lang.org), from an empty folder to the Chrome Web Store.

You write three Blood functions and some CSS. No JavaScript.

[**BloodNews**](https://github.com/ja-818/bloodnews) is made with it. It makes Hacker News easy to read:

| Stories | Comments |
|---|---|
| ![A list of stories with big titles, points and comments](https://raw.githubusercontent.com/ja-818/bloodnews/main/app/store/1-stories.png) | ![A thread with lines that show who answers whom](https://raw.githubusercontent.com/ja-818/bloodnews/main/app/store/2-comments.png) |

> Early and experimental. It's built on [blood-web](https://github.com/anomalyco/blood-web), which is days old and may change completely, so it's pinned here to one exact version. This is a community project, not made by the Blood team.

## Just want BloodNews?

You don't need Blood. On Linux or a Mac:

```sh
curl -fsSL https://raw.githubusercontent.com/ja-818/blood-extensions/main/install.sh | sh
```

[Its own page](https://github.com/ja-818/bloodnews#install-it) has the details, and how to remove it.

## Make your own

**1. Get the tools.** Blood, and Clang 16 or newer with `wasm-ld`:

```sh
curl -fsSL https://blood-lang.org/install.sh | sh
export PATH="$HOME/.blood/bin:$PATH"

sudo apt install clang lld     # Debian, Ubuntu
sudo pacman -S clang lld       # Arch
brew install llvm lld          # macOS
```

Then this repository:

```sh
git clone https://github.com/ja-818/blood-extensions
export PATH="$PWD/blood-extensions:$PATH"
```

It's tested on Linux with Chromium. It should work on macOS, but nobody has tried yet: please tell us.

**2. Start one.** It already works, on example.com.

```sh
blood-ext new my_ext
cd my_ext
```

**3. Build it while you look at it.** This opens Chromium, and the page refreshes every time you save. With Google's own Chrome, it tells you how to load it once, and then it refreshes the same way.

```sh
blood-ext run
```

Working with an AI agent? `AGENTS.md` in your new folder has everything it needs.

**4. Use it.** This makes the zip and puts it in your browser.

```sh
blood-ext pack
blood-ext install app/store/ready/my_ext-0.1.0.zip
```

**5. Share it.** Give it a repository of its own, put that zip in a release there, and anyone can install it, with or without Blood:

```sh
blood-ext install you/your-extension
curl -fsSL https://raw.githubusercontent.com/ja-818/blood-extensions/main/install.sh | sh -s -- install you/your-extension
```

For an update, raise the version, pack again and make a new release. People get it by running the same command.

**6. Or publish it in the Chrome Web Store,** where installing is one click for everyone. `blood-ext pack` also checks what the store would refuse, and writes `answers.md`, with a text for every box of its form. The screenshots need Node.

```sh
npm install && npm run shots   # screenshots
blood-ext pack
```

Then upload the zip to the [Chrome Web Store](https://chrome.google.com/webstore/devconsole). You need a developer account, which costs $5 once, and the address of a page with your privacy policy: `answers.md` has the text. Google reviews it before it goes out. For updates, raise the version and pack again.

## What you write

Three functions, in `app/app.blood`:

```rust
pub fn start(move page: ext.Page) -> Option<State>                              // read the page once
pub fn on(mut s: State, move msg: Msg, ev: web.Event, mut cmds: web.Cmds<Msg>)  // someone did something
pub fn draw(s: State, mut v: web.View<Msg>)                                     // what it looks like now
```

Plus `extension.json` (its name and which sites it's for), `style.css`, two icons, and fonts if you want them.

## What it takes care of

- **Sites that forbid WebAssembly.** Hacker News is one, and Blood can't run inside their pages. So Blood runs in a small hidden frame of the extension, and only its drawing instructions reach the page.
- **Never a blank page.** If your code fails, takes too long to start, or says it doesn't know this page, the original comes back.
- **One switch.** Your extension's button in the browser turns it on and off, and so does its icon in the corner of the page. Every open page follows, without loading again.
- **Light, dark, or the system's.** Write your colors once with CSS's `light-dark()`, and `ext.set_theme` changes every open page.
- **It stays a real page.** Scrolling, find, text selection, `#links` and the back button work as usual. Your styles and the site's don't touch.
- **Text from the page is safe to show.** Only formatting and safe links come through.
- **It asks for little.** The only permission is `storage`, to remember whether it's on, the theme and what you save.
- **Installing is honest.** `blood-ext install` only takes extensions packed by `blood-ext`, and it reads what they can do from the file itself. It shows you their sites and asks.

## Limits

- Chrome and browsers based on it. Only one of these extensions can draw a page at a time. It covers the whole page: adding a small piece to an existing page isn't there yet.
- The page is read once, when it opens. Sites that build themselves with JavaScript after that won't work yet.
- From blood-web's commands: saving, scrolling and focus. The others print a warning.
- Each project has its own copy of the library, in `ext/`. There's no command to update it yet.

## Working on this repository

[`AGENTS.md`](AGENTS.md) says how it's organized. To run every check:

```sh
blood check && blood lint && blood test
npm install && blood-ext build test/sample && npm test   # in a real Chrome
```

## License

[MIT](LICENSE). `ext/js/blood-dom.js` comes from blood-web, also MIT.
