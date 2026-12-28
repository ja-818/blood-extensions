// Screenshots for the Chrome Web Store, in the size it asks for. Up to five.
import { open } from "./open.mjs";
import { pages } from "./pages.mjs";

const b = await open(new URL("../app/dist", import.meta.url).pathname, { pages, viewport: { width: 1280, height: 800 } });
await b.visit("https://example.com/");
await b.page.screenshot({ path: new URL("../app/store/1.png", import.meta.url).pathname });
await b.close();
