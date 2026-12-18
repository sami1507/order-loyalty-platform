# Mawqid — ordering & loyalty platform

Order ahead, follow the order live, pick it up — for a restaurant, café or drinks shop.
One installable web app with three connected sides: the **customer**, the **shop and its
staff**, and the **developer**, with an isolated sandbox. Arabic (right-to-left) by
default, English complete.

> **Status: work in progress.** The core journey is built and verified end to end; several
> management screens are not. `PLAN.md` has the full acceptance list with what is done,
> partly done and not started. «مَوقِد» is a **demo brand with a demo address**, not a real shop.

| Menu (Arabic) | Options | Tracking | Menu (English) |
|---|---|---|---|
| ![Menu](docs/screens/01-menu-ar.png) | ![Options](docs/screens/02-product-options.png) | ![Tracking](docs/screens/07-tracking-preparing.png) | ![English](docs/screens/12-menu-en.png) |

![Cashier board](docs/screens/08-board-arrived.png)

More in [`docs/screens`](docs/screens): cart, checkout, manager screen, menu editor (16, 17 — taken on the fallback font), shop settings (18–21), number screen, account, developer console.

## What works today

**Customer**
- Menu of 32 products in 8 categories with search, category filters, favourites and "available only".
- Options per product: required and optional groups with limits and prices (size, milk, sugar, ice, extras, doneness, removals, sauce, portion), quantity and a note.
- Cart with discount code and points redemption. Every price is computed by the server.
- Checkout shows the shop, branch, address, direction links, "pickup — takeaway", payment method and cancellation policy.
- After the server confirms: order number, 4-digit pickup code with QR, summary and a secret tracking link.
- Live tracking: waiting → accepted → preparing → ready → handed over, plus rejected / cancelled. Payment is shown separately.
- "I have arrived" button, cancel while waiting, order history, order again.
- Optional account by phone code: points wallet and history.

**Shop**
- Board that updates without refreshing: new, in progress, ready, recently closed; search, station filter, late warning, optional chime.
- Roles: owner, manager, cashier, prep (kitchen / bar). Prep staff see and finish their own station only.
- Accept, reject with reason, move the promised time (+5 / +10 / manual with reason), hand over against the pickup code, confirm cash.
- Manager screen: today's numbers from stored orders, pause / resume orders, force open or closed for a set time with a reason, product availability, change log.
- Menu editor (`/staff/menu`, manager and owner): add and edit products — names and descriptions in both languages, price, category, preparation station and time, stock, per-order limit, picture, featured, which option groups apply — archive and restore them; rename and re-price options or mark them unavailable; add, rename and hide categories. Two screens editing the same item cannot overwrite each other, and every change is written to the change log with the values before and after.
- Shop settings (`/staff/settings`, manager and owner): weekly opening hours with up to three periods a day and nights past midnight, holidays and special hours for a date, and discount codes (percentage or fixed amount, minimum order, usage limit, first and last day, on / off). A seven-day preview shows what customers will actually find, computed by the same database function that accepts or refuses orders.
- Staff accounts (`/staff/team`): the owner manages every account, a manager manages cashiers and prep staff only. A new account or a reset produces a temporary password that is shown once; the person must replace it at first sign-in, and until then the server refuses everything else. Nobody can change their own role or switch themselves off, the shop always keeps one active owner, and switching an account off signs it out everywhere at once. Every staff member can change their own password (key button).
- Shop identity and rules (`/staff/identity`, owner only): shop and branch names, type of business, address and map point, the usual preparation window, cancellation policy, service fee, tax rate and the loyalty rule, with a worked example of the rule in the owner's own numbers. Currency and time zone can be chosen before the first order and are fixed afterwards. Only the fields that changed are logged, with before and after.
- Public number screen with order numbers only.

**Rules enforced on the server**
- Opening hours from the database clock in the shop's time zone, including nights past midnight, daylight-saving changes, dated exceptions and manager overrides. Re-checked when an order is submitted.
- A changed price or sold-out item between cart and submit is refused and shown again for confirmation.
- Menu edits are checked on the server: role, the shop the category / station / option group belongs to, and that no combination of options can take a price below zero. An order already placed keeps its own copy of names, prices and options, whatever is edited or archived later.
- A double tap or a retry returns the same order, never a second one.
- The last piece of a limited item goes to exactly one of two simultaneous customers.
- Loyalty points are granted once, only after the order is both handed over and paid, in either order. Redeemed points are held, then committed or released — never spent twice.
- Customers can read only their own orders and wallet (PostgreSQL row-level security); staff only their own branch.

**Developer**
- Console with environment, database, migrations and counts. Read-only on live.
- Sandbox: a second process with its own database, its own sessions, a "test mode" banner and `TEST-…` order numbers. "Preview without sending" and "send test order" exist only there.

## Release scope

Managers can create option groups with their choices, reorder categories, edit prices, set availability and manage codes, hours and staff. Customers have order history, a notification centre, ratings after handover and a printable menu QR. Payment simulation is confined to the sandbox. Ready alerts are optional and require the worker below.

Photo uploads and storage, adding or removing individual choices in an existing group, manual product ordering, logo and colours, email delivery of temporary passwords, SMS delivery and device verification remain open. See PLAN.md.

## Run it

Requirements: Node.js 22.12+, PostgreSQL 16+.

```bash
# 1. databases — the role needs CREATEROLE once, to create the two restricted roles
psql -U postgres -c "create role olp login password 'change-me' createrole"
for db in olp_live olp_sandbox olp_test; do psql -U postgres -c "create database $db owner olp"; done

# 2. configuration
cp .env.example .env        # then set the passwords in it

# 3. install, create schema and demo data
npm install
npm run db:reset            # live database
npm run db:reset:sandbox    # sandbox database

# 4. run
npm run dev                 # live     → http://localhost:3000
npm run dev:sandbox         # sandbox  → http://localhost:3001  (second terminal)
```

`db:reset` drops and rebuilds a database and is refused when `NODE_ENV=production`.
For an existing database use `npm run db:migrate`.

The seeded weekly hours are Sun–Wed 09:00–23:00 and Thu–Sat 09:00–00:30
(Asia/Jerusalem). Outside them the shop is closed and refuses orders — sign in as the
manager and use "Open the shop now" to try the journey at any hour.

### Where things are

| Address | What |
|---|---|
| `/` | Customer menu |
| `/cart`, `/checkout`, `/t/<secret>` | Cart, confirmation, tracking |
| `/orders`, `/account` | History, points wallet |
| `/staff`, `/staff/manage` | Order board, manager screen |
| `/display` | Public number screen |
| `/dev` | Developer console |

### Demo accounts

Password: the value of `SEED_PASSWORD` in `.env`. With `DEMO_MODE=true` the sign-in
page also offers one-click buttons — for these six seeded accounts only, never for an
account created in the app.

| Role | E-mail |
|---|---|
| Owner | `owner@mawqid.demo` |
| Manager | `manager@mawqid.demo` |
| Cashier | `cashier@mawqid.demo` |
| Kitchen | `kitchen@mawqid.demo` |
| Bar | `bar@mawqid.demo` |
| Developer | `dev@mawqid.demo` |

Demo customer: phone `+972500000001` with 250 points. Discount code: `WELCOME10`
(10 %, minimum ₪20). In demo mode the phone verification code is shown on screen,
because no SMS provider is connected.

## Checks

```bash
npm run check     # format, lint, typecheck, 106 tests against TEST_DATABASE_URL, build
```

Browser journey (needs both servers running on freshly reset databases):

```bash
npm run build && npm run db:reset && npm run db:reset:sandbox
npm run start &  npm run start:sandbox &
npm run e2e                # 121 checks; add `-- --shots` to rewrite docs/screens
```

It drives five separate browser sessions — customer on a phone, cashier, kitchen, bar,
public screen — through order, acceptance, a time change, arrival, readiness, handover
and payment, then switches to English, signs a customer in, and proves that a sandbox
test order never reaches the live database. It ends in the menu editor: the manager
renames and re-prices a product, the customer's menu shows it, an order is placed and
accepted at the new price, a second screen's conflicting save is refused, and the order
keeps its name and price after the product is re-priced again and archived. Before
that, the manager creates a discount code that a customer's cart then accepts, changes
the weekly hours, and adds and removes a holiday; then creates a cashier account, who
signs in on a phone with the temporary password, must choose her own, reaches the board,
and is signed out the moment the manager switches the account off; and the owner renames
the shop and sets a tax rate, which a new visitor and a server quote then show. Twenty-six screens are checked with axe-core (WCAG 2.1 A / AA). The same steps run in GitHub Actions.

## How it is put together

```
db/migrations/      SQL: schema, opening-hours functions, row-level security
src/server/         domain logic — pricing, orders, loyalty, hours, auth, events
src/server/api.ts   every HTTP endpoint: routing, validation, CSRF check, one error format
src/app/            Next.js routes; /api/* delegates to src/server/api.ts
src/ui/             React screens, design system, Arabic / English dictionary
scripts/            environment runner, database CLI, illustrations, browser journey
tests/              Vitest suites that run against a real PostgreSQL database
```

- **Money** is integer minor units with a currency; totals are recomputed on the server for every quote and every order.
- **Writes** happen in server transactions. Placement locks the branch row, so order numbers are gapless and concurrent submits are serialised.
- **Reads** for customers and staff run as restricted database roles with per-request claims, so row-level security — not application code — decides which rows exist for the caller.
- **Realtime**: PostgreSQL `NOTIFY` on commit → Server-Sent Events. A message only means "read again"; screens fall back to polling when the stream drops.
- **Sandbox**: `scripts/run.mjs sandbox …` starts the same code with `SANDBOX_DATABASE_URL`, refuses to start if it equals the live one, and uses separate cookie names.
- **Images**: `npm run art` redraws the 32 original SVG illustrations in `public/menu`.
- **Font**: designed for Thmanyah Sans, which is licensed and therefore not in this repository. A clone runs on the bundled fallback, Readex Pro; with the licensed files installed locally the app embeds them inside a generated stylesheet, never as downloadable files. See `docs/FONTS.md`. The screenshots show the licensed font.

## Deploying, backing up, restoring

Not yet exercised on a real host — treat this as the intended procedure.

- Any Node.js host plus PostgreSQL. Run **two services** from one build: `npm run start` (live) and `npm run start:sandbox`, each behind its own hostname, with `LIVE_URL` / `SANDBOX_URL` set.
- Set `DEMO_MODE=false` for real customers. Staff then sign in with passwords only, and customer phone verification stays unavailable until an SMS provider is connected.
- Serve over HTTPS (session cookies become `Secure`). The reverse proxy must not buffer `text/event-stream` responses.
- Deploy: `npm ci && npm run build && npm run db:migrate`, then restart both services.
- Migrations only add to the schema so far. `0004_menu_management.sql` (versions and archiving for the menu editor) carries its manual undo steps in its header; take a backup before migrating a database that holds real orders, and roll back by restoring it or by running those steps and redeploying the previous build.
- `0006_staff_accounts.sql` adds `must_change_password` and `version` to `users` (undo steps in its header)
- `0005_shop_settings.sql` adds a version column and a date-order check to `coupons`; its undo steps are in its header too
- Backup: `pg_dump --format=custom --file=olp_live_$(date +%F).dump "$DATABASE_URL"`
- Restore into an empty database: `pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" olp_live_YYYY-MM-DD.dump`
- The schema is plain PostgreSQL with row-level security, written so it can be moved to Supabase; that move has not been made.

## Known limits

- Rate limiting is in memory, per process.
- Staff passwords: the only rule is a minimum of 10 characters; there is no second factor. A temporary password is shown on screen to whoever created the account — nothing is e-mailed. A staff e-mail address cannot be changed after creation.
- No Content-Security-Policy header yet.
- The service worker caches the app shell and pictures only; orders cannot be placed offline, by design.
- Without push configuration, alerts require the tracking page to stay open.
- The chime, full-screen mode, printing and PWA installation are built but were not verified by an automated test.
- One ESLint rule (`react-hooks/set-state-in-effect`) is switched off; the reason is in `eslint.config.mjs`.

## ملخص بالعربية

**مَوقِد** منصة طلبات وولاء لمطعم أو مقهى أو محل مشروبات: تطبيق ويب قابل للتثبيت بثلاث
جهات مترابطة — الزبون، والمحل وموظفوه، والمطوّر — مع بيئة تجريبية معزولة. العربية
(من اليمين إلى اليسار) هي الافتراضية والإنجليزية كاملة. الاستلام من المحل فقط.

- **الزبون:** منيو من 32 صنفًا مع اختيارات وإضافات، سلة بكود خصم واستبدال نقاط، تأكيد يعرض عنوان المحل وطريقة الدفع، ثم رقم طلب وكود استلام ومتابعة مباشرة وزر «وصلتُ إلى المحل».
- **المحل:** لوحة طلبات تتحدّث وحدها، أدوار مستقلة (مالك، مدير، كاشير، تحضير)، قبول ورفض بسبب، تعديل الوقت، تسليم بالكود، تأكيد الدفع نقدًا، إيقاف الطلبات، استثناءات ساعات العمل، وشاشة أرقام عامة.
- **الخادم يتحقق من كل شيء:** الأسعار، ساعات العمل بتوقيت المحل، عدم تكرار الطلب، آخر قطعة، ومنح النقاط مرة واحدة بعد التسليم وتأكيد الدفع معًا.
- **المطوّر:** لوحة للقراءة في البيئة الحية، وبيئة تجريبية بقاعدة بيانات وجلسات مستقلة وأرقام تبدأ بـ `TEST-`.

يدعم محرر المنيو مجموعات الخيارات، والأسعار، والتوفّر، وترتيب التصنيفات. تشمل شاشات الإدارة القسائم وساعات العمل والموظفين. يعمل محاكي الدفع في البيئة التجريبية فقط. يحتاج تنبيه الجاهزية في الخلفية إلى إعداد خاص واختبار على جهاز. تبقى صور المحل وشعاره وألوانه وتسليم رمز التحقق من متطلبات الإصدار المفتوحة. التفاصيل في `PLAN.md`
و`PROGRESS.md`، وأدلة الأدوار في `docs/GUIDES.md`. «مَوقِد» علامة تجريبية بعنوان تجريبي
وليست محلًا حقيقيًا. الواجهة مصمَّمة لخط ثمانية، وملفاته غير موجودة في هذا المستودع لأن
ترخيصه يمنع إعادة توزيعها؛ من ينسخ المستودع يرى الخط البديل المعلن (Readex Pro)،
واللقطات مأخوذة والخط المرخّص مركّب محليًا. التفاصيل في `docs/FONTS.md`.

## Licence

MIT — see `LICENSE`. Menu illustrations are original work generated by this repository.
Readex Pro is distributed under the SIL Open Font License by its authors. Thmanyah Sans
is the property of thmanyah Publishing and Distribution and is not part of this repository.

### Review migration 0007

Back up each database separately with pg_dump -Fc. Stop writers. Apply npm run db:migrate to the intended database and node scripts/run.mjs sandbox tsx scripts/db.ts migrate to the sandbox. Never reset a populated installation. Check an existing order and its price, then use a disposable pair of databases for npm test and npm run e2e as described above. Verify that only the sandbox accepts a simulated payment. For rollback, stop both processes, retain the migrated databases, and restore each pre-upgrade dump into a separate empty database with pg_restore. Check row counts and reconcile writes since the snapshot before switching the previous build to it. Do not discard ratings or convert simulated settlements to cash.

## One ready alert per order

Migration 0008 adds a restricted subscription table. It does not change existing orders. Back up the database and run the normal migrations before enabling the feature. The app defaults to the open-page alert. Sandbox and demo mode disable push. Optional Web Push uses HTTPS, a supported browser and a separate long-running process.

- Configure PUSH_ENABLED, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto contact) in the server environment. Keep the private key out of browser bundles and logs. Only enable delivery in an explicitly authorized environment.
- Start the worker using npm run push:worker with the same DATABASE_URL and VAPID configuration. Set PUSH_ENABLED=true in the app and worker only when operational. Use a process supervisor and monitor retries. The worker uses tsx, so include the project development tools in its runtime.
- Each opt-in covers one order. The service supports FCM, Mozilla and Apple browser push endpoints. The notification opens /orders and contains no order number, tracking link or customer details. Disabling an alert removes this order’s registration without unsubscribing other orders. The worker expires registrations after 24 hours, removes closed orders, skips alerts older than 15 minutes, and retries transient errors up to four attempts. Delivery depends on browser settings and network availability.
- Run npm test -- tests/push.test.ts with TEST_DATABASE_URL limited to a disposable test database. The test encrypts a fixture and uses a simulated transport. Verify a real closed-browser notification and revocation separately before release. Do not use customer subscriptions for testing.
- To roll back, stop the worker, switch off PUSH_ENABLED and restart the app. The previous build ignores the extra table. Treat subscription endpoints as sensitive, restrict access to backups and review retention of outstanding subscriptions if a worker stays offline.
