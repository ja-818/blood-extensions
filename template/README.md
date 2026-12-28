# starter

A Chrome extension in [Blood](https://blood-lang.org).

```sh
blood-ext run      # see it, and see every change as you save
blood-ext build    # make app/dist, to load in Chrome
blood-ext pack     # make the zip, and the answers for the Chrome Web Store
blood-ext install app/store/ready/starter-0.1.0.zip   # put it in your browser
```

The extension is in `app/`: `app.blood` is what it does, `style.css` how it looks, and `extension.json` its name, version and sites. `ext/` is the library it's built with.

```sh
blood test                    # its logic
npm install && npm test       # in a real Chrome, after blood-ext build
npm run shots                 # screenshots for the store
```
