# Brand font — Thmanyah Sans

The interface is designed for **Thmanyah Sans**. The font is licensed, so its files are
**not in this repository and must never be added to it**.

- With the files installed (below), the app uses Thmanyah Sans.
- Without them — for example after a plain `git clone`, or in CI — it uses **Readex Pro**
  (SIL Open Font License), which ships with the app. Readex Pro is a declared fallback;
  it is not Thmanyah and is never called that.

The screenshots in `docs/screens` were taken on the owner's set-up with the licensed
font installed.

## What the licence says, in short

From the licence shipped with the font (`LICENSE.pdf`, © 2026 thmanyah Publishing and
Distribution). This is a summary for developers, not legal advice — read the original.

- Allowed: personal and commercial use, including websites and applications.
- Embedding in a website or web application is allowed **only as part of a compiled,
  packaged or obfuscated product**.
- Not allowed: redistributing, uploading or hosting the files for download; making them
  available in a way that lets visitors extract them as font files, web embedding
  included; modifying, converting into a derivative, or renaming; removing its notices.
- The files are obtained only from the official site, https://font.thmanyah.com.

## How this project follows it

- `fonts/` is git-ignored. The files live only on the machine that runs the app.
- The files are used **exactly as downloaded**: original names, no conversion, no
  subsetting.
- They are **not** under `public/` and have no address of their own —
  `/fonts/licensed/…` answers 404 (checked by `npm run e2e`).
- At run time `src/server/brandFont.ts` embeds them as data inside one generated
  stylesheet, `/brand-font.css`, registered under the font's real name. The build output
  (`.next`) never contains them.

## Installing

1. Get the font from https://font.thmanyah.com with your own e-mail address.
2. Copy these three files, unchanged, from `thmanyahsans/woff2/` into `fonts/licensed/`
   at the project root:

   ```
   fonts/licensed/thmanyahsans-Regular.woff2
   fonts/licensed/thmanyahsans-Medium.woff2
   fonts/licensed/thmanyahsans-Bold.woff2
   ```

3. Restart the server. `GET /brand-font.css` now answers 200 and the interface switches.

## Before a public deployment

Any font a browser can render can, with effort, be recovered from the page. Embedding
it as data in a stylesheet is the usual way to meet a "packaged, not downloadable"
condition, but whether it satisfies this particular licence is Thmanyah's call, not
ours. **Ask ask@thmanyah.com to confirm before putting the font on a public site, and
keep the answer.** Until then, use it on your own machines only; the public demo, if
there is one, should run on the fallback.
