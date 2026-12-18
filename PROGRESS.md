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

## Session 2 — Monday 7 December 2026 — the menu editor

Branch `feat/menu-management`, opened as a pull request against `main`. Not merged, not deployed.

### Why this first
The largest open gap in the acceptance list (7.5): the shop could switch a product off, but
could not change a price, a name, a category or an option without a developer. The order
service of the LOCO proposal (`sami1507/nidaaqueue`, branch `orders`, commit `b7bf1a0`) was
read as the reference for this domain. What was taken from it, adapted to this stack:

| From the reference | Here |
|---|---|
| The owner's price / availability change names the version it saw; a change made elsewhere is not overwritten (`setMenuItem`, `stale_menu`) | `version` on products, options and categories; a stale save answers 409 `stale_menu` and the form reopens on the newer copy |
| Every menu change is logged with the values before and after (`menu_changes`) | `audit_log` rows `product.create / update / archive / restore`, `option.update`, `category.create / update`, changed fields only |
| An order keeps its own copy of lines and prices; later menu changes never touch it | Already true here (`order_items` snapshot); now proven against the editor by tests and the browser journey |
| Role decides on the server what may be done | `requireLead` in `src/server/menuAdmin.ts`; cashier and prep get 403 |

Not taken: its in-memory menu file, PIN sign-in and single-process cache — this project's
PostgreSQL tables, accounts and row-level security are the stronger base. No code, images or
fonts were copied from the reference.

### Built
- Migration `0004_menu_management.sql`: `version` on `products`, `options`, `categories`; `products.archived_at`; a partial index. Additive; manual undo steps are in its header.
- `src/server/menuAdmin.ts`: read model for the editor; create / update / archive products; update options; create / update categories. Validates that category, station, option groups and picture belong to the shop, and that no allowed combination of options can take a price below zero.
- `GET` and `POST /api/staff/menu` with zod schemas (lengths, ranges, version required for edits).
- Archived products leave the public menu and are refused by the cart; counted-stock movements and the sold-out toggle bump the product version, so a form opened before them cannot overwrite a newer stock figure.
- `/staff/menu` screen (Arabic and English, phone to desktop): search, category filter, product form, options tab, categories tab; loading, empty, error and conflict states; a "Menu" tab for the manager and the owner only.

### Verified in this session (cloud workspace: Node 22.23, PostgreSQL 16, Chrome)

| Check | Result |
|---|---|
| Baseline before any change, commit `c5f942e` | format, lint, typecheck pass; 57 tests pass; build pass; browser journey 56 passed, 0 failed |
| `npm run format:check`, `npm run lint`, `npm run typecheck` | pass |
| `npm test` | 75 passed in 7 files (18 new in `tests/menu-admin.test.ts`) |
| `npm run build` | pass |
| `npm run e2e` on freshly reset live + sandbox databases | 76 passed, 0 failed (20 new checks under "Menu editor") |
| axe-core WCAG 2.1 A / AA on the editor list and the product form | 0 violations |
| Editor at 390, 820 and 1280 px wide, Arabic and English | no sideways scrolling, no console errors |

Bugs found by these checks and fixed before the pull request: an order for a product with
unlimited stock bumped its version, so the manager's next save was refused for no reason;
after a refused save the form stayed on the outdated copy; the count inside a selected filter
chip failed colour contrast.

### Not verified
- The licensed font is not in this workspace: screenshots 16 and 17 show the fallback font, the older ones were left untouched.
- The editor on a real phone or with a screen reader (automated checks only).
- The migration against a database holding real orders (it ran on freshly seeded databases only).
- GitHub Actions for this branch — see the pull request for the run.

### Still open in this area
Photo upload (needs the storage decision), creating option groups and adding / removing
options, re-ordering, and the coupon / weekly-hours / staff / branding screens.

## Session 3 — Monday 7 December 2026, evening — shop settings

Branch `feat/shop-settings`, stacked on `feat/menu-management` (pull request #1, still
open). It is stacked rather than cut from `main` because both changes extend the same
files (routes, dictionary, staff navigation, styles); from `main` the two would conflict.
Nothing here was pushed to `main` and nothing was merged.

### Built
- `/staff/settings` for the manager and the owner:
  - **Weekly opening hours** — up to three periods a day, nights past midnight, closed days.
  - **Holidays and special hours** for a date, today or later.
  - **Discount codes** — percentage or fixed amount, minimum order, usage limit, first and last day (as days in the shop's time zone), on / off.
  - **Seven-day preview** computed by `branch_intervals`, the function the server itself uses to decide whether the shop is open.
- `src/server/shopSettings.ts`: role checks, overlap detection on a seven-day circle (so Saturday night into Sunday is caught), a schedule fingerprint and a coupon `version` so a second screen cannot silently overwrite a newer save, audit entries with before / after for every change.
- `db/migrations/0005_shop_settings.sql`: `coupons.version` and a check that a code's last day is not before its first. Additive; undo steps in the header.
- A link from the manager screen's hours table to the editor.

### Verified in this session (cloud workspace: Node 22.23, PostgreSQL 16.15, Chrome 153)

| Check | Result |
|---|---|
| Baseline on `feat/menu-management` (`31e0b18`) with only the server part of this change | browser journey 76 / 0 |
| `npm run check` | format, lint, typecheck pass · 84 tests pass (9 new in `tests/settings.test.ts`) · build pass |
| `npm run e2e` on freshly reset live + sandbox databases | 93 passed, 0 failed (17 new) |
| axe-core WCAG 2.1 A / AA on the settings screen (4 states: desktop, code form, with an exception, phone in English) | 0 violations |
| Settings at 390 px | no sideways scrolling |

Found on the way: the first full journey run failed in the *menu editor* section, not in
the new one — the new section signed in three more times and the run hit the sign-in
rate limit (10 per 5 minutes per address). The limit is right; the new section now
reuses sessions that are already open.

### Not verified
- A real phone or a screen reader. In the test browser (US locale) the native time field shows "09:00 AM" and is slightly clipped at 390 px; a 24-hour locale shows "09:00".
- The migration against a database that holds real orders.
- Screenshots 18–21 were taken with the licensed font installed in this workspace; 16 and 17 (previous session) show the fallback.

### Still open in this area
Staff accounts and branding / identity screens; creating option groups; photo upload.

## Session 4 — Wednesday 9 December 2026 — staff accounts

Branch `feat/staff-accounts`, stacked on `feat/shop-settings` (pull request #2), which is
stacked on `feat/menu-management` (#1). Both were still open and unreviewed when this
session started. Nothing was pushed to `main`; nothing was merged.

### Built
- `/staff/team`: list, create, edit, switch off and on, reset password.
- Authority, decided on the server from the database: the owner manages everyone; a manager manages cashiers and prep staff and cannot hand out the manager or owner role; nobody changes their own role or switches themselves off; the shop keeps at least one active owner. The acting person's role is re-read inside the transaction, so a request that began before a demotion cannot finish with the old authority.
- Temporary passwords: generated by the server (12 characters, about 59 bits), returned once in the response, stored only as a hash, never written to the change log. Until the person replaces it, every staff endpoint except the password change answers `403 password_change_required`.
- Own password change for every staff member (key button): asks for the current password, closes the account's other sessions.
- Switching an account off, or resetting its password, deletes its sessions at once.
- Hardening that the new screen made necessary:
  - One-click demo sign-in now works for the six seeded accounts only. Before, with `DEMO_MODE=true`, any active account whose address ended in `.demo` could be entered without a password — harmless while accounts could only come from the seed, not once they can be created in the app.
  - Sign-in rate limit is now per account and address (10 / 5 min) plus per address (40 / 5 min). The old limit of 10 sign-ins per address would lock out a shop at shift change, and had already tripped the browser journey.
- `db/migrations/0006_staff_accounts.sql`: `users.must_change_password`, `users.version`. Additive; undo steps in the header.

### Verified in this session (cloud workspace: Node 22.23, PostgreSQL 16.15, Chrome 153)

| Check | Result |
|---|---|
| `npm run check` | format, lint, typecheck pass · 95 tests pass (11 new in `tests/team.test.ts`) · build pass |
| `npm run e2e` on freshly reset live + sandbox databases | 107 passed, 0 failed (14 new) |
| axe-core WCAG 2.1 A / AA: staff list, new-account form, temporary-password dialog, choose-your-password (phone) | 0 violations |

### Not verified
- A real phone or a screen reader.
- The clipboard "copy" button (needs a secure context and a user gesture; not exercised by the journey).
- The migration on a database that holds real accounts.
- No penetration test: the rules above are covered by the tests listed, nothing more is claimed.

### Deliberate limits
- The temporary password is shown to whoever creates the account; nothing is sent by e-mail or SMS (no provider is connected).
- Password rule: at least 10 characters. No second factor, no breached-password check.
- A temporary password does not expire on its own; it stops working when it is replaced or when a new one is issued.
- An e-mail address cannot be changed after creation; accounts are never deleted.

### Still open in this area
Branding / identity screen; creating option groups; photo upload.

## Session 5 — Wednesday 9 December 2026, evening — shop identity

Branch `feat/shop-identity`, stacked on `feat/staff-accounts` (pull request #3). The
owner was told that three stacked, unreviewed pull requests were enough and asked to
continue anyway; this is the fourth. Nothing was pushed to `main`; nothing was merged.

### Built
- `/staff/identity`, **owner only**: shop names and tagline in both languages, type of business, the "demo shop" flag; branch names, address, map point (with a link to check it), phone, the "demo address" flag; the usual preparation window and the cancellation policy; service fee and tax rate; the loyalty rule with a worked example.
- Currency and time zone: editable while the shop has no orders, refused afterwards (`409 locked_after_orders`) — every stored price and opening hour would otherwise change meaning. The time zone must be one PostgreSQL knows; the currency one the runtime knows.
- A save quotes the fingerprint of what the form showed (`409 stale_identity` otherwise). Only the fields that really changed are written to the change log, with before and after; saving unchanged values logs nothing.
- No migration: every column already existed.

### Verified in this session (cloud workspace: Node 22.23, PostgreSQL 16.15, Chrome 153)

| Check | Result |
|---|---|
| `npm run check` | format, lint, typecheck pass · 102 tests pass (7 new in `tests/identity.test.ts`) · build pass |
| `npm run e2e` on freshly reset live + sandbox databases | 115 passed, 0 failed (8 new) |
| axe-core WCAG 2.1 A / AA on the identity screen, desktop and phone | 0 violations |
| Identity screen at 390 px | no sideways scrolling |

One test of mine was wrong, not the code: it assumed the seeded branch had no phone number.

### Not verified
- A real phone or a screen reader.
- Changing currency or time zone on a real installation (only on a freshly seeded database, before any order).
- With seven tabs the staff header wraps onto a second line below about 1200 px; it works but has not been tested with users.

### Not built in this area
A configurable logo and brand colours (the logo needs file storage, like product photos).


## Release review, 16 December 2026

Built on feat/shop-identity (PR #4). Menu groups are created with their choices in one transaction. An unchanged duplicate is rejected. Category ordering checks the current list. Download the menu QR on the public-facing origin intended for scanning. The order timeline now appears in My orders, with a projection of customer-visible events and no staff notes. Ratings become available after handover. The simulated payment actions appear only on sandbox tracking pages. No payment credentials or delivery provider are involved.

Windows baseline failed to find Node through the shell wrapper. Local package entry points now run through the active Node executable. On PostgreSQL 16, tests passed (103) and the live/sandbox browser run passed (121 checks). Tested upgrade from seeded 0006 and new databases. The first migration draft rejected unrated orders and was corrected before commit. Device installation, physical QR/print, closed-tab Web Push, uploaded images, logo and colour settings remain unverified or incomplete.

## 18 December 2026

Migration 0008 and the ready-alert worker add opt-in Web Push per order. Read the configuration and rollback steps in README before enabling. Local PostgreSQL tests passed (106). Chrome passed the regular 121 checks and two extra width checks. Opt-in, reload and revocation used a synthetic browser subscription on an isolated third server. Encryption was tested with generated keys and a stub sender. No real notifications or credentials were used. Closed-browser delivery on physical devices is still open.
