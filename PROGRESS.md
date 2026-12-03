# Progress

What was actually done and verified. The acceptance list with per-requirement status is in `PLAN.md`.

## Session 1 — Thursday 3 December 2026

### Built
- PostgreSQL schema (25 tables) with constraints, indexes, three migrations, repeatable seed: demo shop, 8 categories, 32 products, 10 option groups, weekly hours, stations, six staff accounts, a demo customer, one coupon.
- Row-level security with two restricted database roles; customer and staff reads go through them.
- Opening hours as SQL functions: weekly schedule, nights past midnight, daylight saving, dated exceptions, manager overrides, "open" versus "orders paused".
- Server domain logic: cart pricing and validation, rule-based preparation estimate, idempotent order placement with stock and coupon handling, the full order lifecycle with role permissions, time adjustments, arrival, separate payment confirmation, loyalty ledger (reserve / commit / release / earn once), staff and customer sign-in.
- One HTTP layer (`src/server/api.ts`) with validation, CSRF check, per-environment cookies and a single error format; Server-Sent Events fed by `LISTEN/NOTIFY`.
- Customer screens: menu, product options, cart, checkout, live tracking with pickup code and QR, order history, account and points.
- Staff screens: sign-in, live order board with station filter, manager screen, public number screen, developer console.
- Sandbox as a second process with its own database, cookies, banner and `TEST-…` numbers.
- Arabic / English dictionary, design system, 32 original menu illustrations, PWA manifest, icons, service worker.
- README, PLAN with acceptance list, role guides, font note, CI workflow.

### Verified in this session (local machine: Node 22.23, PostgreSQL 16.15, Chrome 153)

| Check | Result |
|---|---|
| `npm run format:check` | pass |
| `npm run lint` | pass (one rule disabled on purpose, see `eslint.config.mjs`) |
| `npm run typecheck` | pass |
| `npm test` — 55 tests in 5 files against a real PostgreSQL database | 55 passed |
| `npm run build` | pass |
| `npm run e2e` — browser journey on live + sandbox servers, five sessions | 54 checks passed, 0 failed |
| axe-core WCAG 2.1 A / AA on 14 screens (inside the journey) | 0 violations |
| Data survives a server restart | confirmed: both orders still there after stopping and starting the live server |
| GitHub Actions (run 47042596636) | success — same steps as above |

Bugs found by these checks and fixed before upload: restricted roles had no access to a
re-created schema; `bigint[]` columns arrived as strings so option groups did not render;
the phone layout overflowed sideways; badge text contrast was 4.34:1; a forced-open
period reported the wrong closing time; the "large order" explanation appeared for
ordinary orders; the first version of the browser journey waited on text that is always
on screen, so three of its checks proved nothing — they now watch the live status line.

### Not verified
- PWA installation on a real phone, the staff chime, full-screen mode and printing (built, no automated check).
- Offline behaviour (cached menu notice, polling fallback) — built, exercised by hand only in part.
- "Order again" — built; the cart re-validates it, but no automated test covers the button.
- Several opening intervals in one day (breaks).
- Deployment, backup and restore commands — written, not run on a real host.
- Behaviour under load, and with more than one server process (rate limiting is per process).

### Done / remaining

| Area | Done | Remaining |
|---|---|---|
| Data & permissions | Schema, RLS, seed, migrations | Supabase move (needs the owner's decision) |
| Menu | Browsing, options, search, favourites, availability toggle | Editing products, prices, categories, option groups, images |
| Ordering & tracking | Cart → order → live tracking, cancel, arrival, history, re-order | Printable menu QR, rating |
| Shop operation | Board, roles, ETA changes, handover, payment, pause, hour overrides, numbers | Editing weekly hours and exceptions, staff management, coupons, branding |
| Loyalty | Earn once, redeem with hold, ledger, wallet | Manual adjustments by a manager |
| Notifications | Live updates, toasts, page notifications, staff chime | Notification centre, Web Push |
| Payment | Cash on pickup with staff confirmation | Gateway simulator |
| Developer | Console, sandbox, test order, preview | Deeper diagnostics, log viewer |
| Font | Fallback + integration point | Licensed Thmanyah files from the owner |

### Open decisions for the owner
1. **Backend:** stay on plain PostgreSQL, or create a Supabase project and move Auth / Realtime / Storage to it?
2. **Font:** provide the Thmanyah files (see `docs/FONTS.md`), and confirm web embedding with Thmanyah before a public deployment.
3. **Images:** keep the illustrations, or replace them with photographs he has the rights to?
4. **SMS provider** for the customer verification code.

### Upload
- Repository: https://github.com/sami1507/order-loyalty-platform (public, branch `main`).
- First project commit `bdd77ce` pushed on 3 December 2026; the remote head was read back and matches.
- GitHub Actions run [47042596636](https://github.com/sami1507/order-loyalty-platform/actions/runs/47042596636) on that commit: **success** — format, lint, typecheck, 55 tests, build and the 54-check browser journey all passed on GitHub's runner.
- The repository description and topics could not be set from the build session (settings writes are blocked there); suggested text is in the session report.

## Session 1, evening — the brand font

The owner supplied his licensed copy of the Thmanyah family (with its `LICENSE.pdf`).

- Read the licence shipped with the files. Two consequences: the files cannot go into
  this public repository, and they must not be reachable as downloadable font files.
- Replaced the first integration point (which expected renamed files under `public/`,
  i.e. a download address) with `src/server/brandFont.ts`: the original, unmodified
  files in the git-ignored `fonts/licensed/` are embedded as data in one generated
  stylesheet, `/brand-font.css`, under the font's real name.
- Loaded after first paint, so the page is not blocked by the font.
- Screenshots in `docs/screens` retaken with the font applied.

| Check | Result |
|---|---|
| `npm test` | 57 passed (two new tests for the font stylesheet) |
| `npm run e2e` with the font installed | 56 passed — includes "Thmanyah Sans is installed and applied" and "licensed font files have no download address of their own" |
| Build output searched for font data | none found in `.next/static` |
| GitHub Actions (no font there, fallback path) | first run failed on a test race, see below |

The first CI run on this change ([47168487956](https://github.com/sami1507/order-loyalty-platform/actions/runs/47168487956))
**failed** on one browser check: axe measured a toast while it was still fading in
(blended colours, 3.71:1) on the tracking screen. The toast's real colours pass; the
check was racing the animation. The journey now waits for toast animations to finish
before measuring. The result of the following run is recorded in the portfolio index.

Still open: Thmanyah's confirmation that this form of web embedding is acceptable
before any public deployment with the font (`docs/FONTS.md`). The font files exist only
in the build session's workspace and on the owner's machine; a new environment needs
them supplied again.

