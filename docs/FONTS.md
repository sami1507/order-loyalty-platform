# Brand font

The brief asks for **Thmanyah Sans**. Its licence (font.thmanyah.com/licenses, read on
2 December 2026) allows free personal and commercial use, including in website and app
interfaces, but it does **not** allow redistributing the font files — and a public
GitHub repository is redistribution. The files are also only handed out through an
e-mail form on the official site. So:

- **No Thmanyah file is in this repository**, and none must be added to it.
- The app ships **Readex Pro** (SIL Open Font License) as a declared fallback. It is
  not Thmanyah and is never called that anywhere in the interface.

## Using the licensed font

1. Request the font from https://font.thmanyah.com with your own e-mail address.
2. Convert the weights you need to `.woff2` and name them:
   `brand-regular.woff2`, `brand-medium.woff2`, `brand-bold.woff2`.
3. Put them in `public/fonts/licensed/` (git-ignored) on the machine that builds or runs the app.
4. Restart. `src/app/layout.tsx` detects the files and registers them as the first
   font of the interface; nothing else changes.

## One open licence question

The licence permits embedding only inside a compiled or packaged product and forbids
methods that let users extract the files. Serving `.woff2` files from a public URL is
the normal way a website uses a font, but the licence text does not explicitly name it
as permitted. Before a public deployment with the font, ask Ask@thmanyah.com to
confirm, and keep their answer.
