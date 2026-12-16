// End-to-end journey in real browsers, against two running servers:
//   live    (LIVE_URL,    default http://localhost:3000)
//   sandbox (SANDBOX_URL, default http://localhost:3001)
// Both databases must be freshly reset (npm run db:reset && npm run db:reset:sandbox).
//
//   node scripts/e2e.mjs            journey + isolation + accessibility
//   node scripts/e2e.mjs --shots    also writes screenshots to docs/screens
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const LIVE = process.env.LIVE_URL || 'http://localhost:3000';
const SANDBOX = process.env.SANDBOX_URL || 'http://localhost:3001';
const SHOTS = process.argv.includes('--shots');
const axeSource = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
if (SHOTS) mkdirSync('docs/screens', { recursive: true });

let passed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name} ${detail}`);
  }
}
const step = (title) => console.log(`\n${title}`);
const seen = (page, text, timeout = 15000) =>
  page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
async function shot(page, name) {
  if (!SHOTS) return;
  // If the licensed brand font is installed, wait until it has actually been applied.
  await page
    .waitForFunction(
      () =>
        !document.querySelector('link[data-brand-font]') ||
        [...document.fonts].some((f) => f.family.includes('Thmanyah') && f.status === 'loaded'),
      null,
      { timeout: 8000 },
    )
    .catch(() => undefined);
  // Let transient toasts leave so they do not cover the screen being documented.
  await page
    .waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 9000 })
    .catch(() => undefined);
  await page.screenshot({ path: `docs/screens/${name}.png` });
}

/** A plain API client with its own cookies — used for set-up and for checking what the server stored. */
function client(base) {
  let cookie = '';
  return async (path, body) => {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-olp-client': 'web' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().map((c) => c.split(';')[0]);
    if (set.length)
      cookie = [
        ...cookie
          .split('; ')
          .filter(Boolean)
          .filter((c) => !set.some((s) => s.split('=')[0] === c.split('=')[0])),
        ...set,
      ].join('; ');
    return { status: res.status, body: await res.json(), cookie };
  };
}

async function axe(page, name) {
  // A toast that is still fading in has blended, half-transparent colours; measuring that
  // frame reports a contrast failure that no reader ever sees. Wait for it to settle.
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .every(
            (a) =>
              !(a.effect?.target instanceof Element && a.effect.target.classList.contains('toast')) ||
              a.playState === 'finished',
          ),
      null,
      { timeout: 3000 },
    )
    .catch(() => undefined);
  await page.addScriptTag({ path: axeSource });
  const result = await page.evaluate(() =>
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }),
  );
  check(
    `accessibility: ${name}`,
    result.violations.length === 0,
    result.violations
      .map(
        (v) =>
          `\n      ${v.id} (${v.nodes.length}): ${v.nodes[0].target} — ${v.nodes[0].failureSummary?.split('\n')[1] ?? ''}`,
      )
      .join(''),
  );
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
});
try {
  // ---------------------------------------------------------------- set-up ---
  step('Set-up: the manager keeps both shops open for the run (works at any hour)');
  for (const base of [LIVE, SANDBOX]) {
    const manager = client(base);
    await manager('/api/staff/login', { demo: 'manager@mawqid.demo' });
    const res = await manager('/api/staff/manage', {
      action: 'override',
      mode: 'open',
      minutes: 120,
      reason: 'End-to-end test run',
    });
    check(
      `${base} is open by manager override`,
      res.body.open?.isOpen === true && res.body.open?.source === 'override',
    );
  }

  // -------------------------------------------------------------- customer ---
  step('Customer (phone, Arabic): menu → options → cart → checkout');
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const customer = await phone.newPage();
  await customer.goto(LIVE);
  await customer.locator('article.product').first().waitFor();
  check(
    'page is Arabic and right-to-left',
    (await customer.getAttribute('html', 'dir')) === 'rtl' &&
      (await customer.getAttribute('html', 'lang')) === 'ar',
  );
  check(
    '32 products are listed',
    (await customer.evaluate(
      () =>
        new Set([...document.querySelectorAll('article.product .product-name')].map((n) => n.textContent))
          .size,
    )) === 32,
  );
  check(
    'open badge says the shop is open',
    await customer.locator('.badge-open.is-open').first().isVisible(),
  );
  check('no sandbox banner on the live site', (await customer.locator('.strip.sandbox').count()) === 0);
  await axe(customer, 'menu');

  // The brand font is licensed and never committed: present on the owner's machine, absent in CI.
  const fontSheet = await fetch(`${LIVE}/brand-font.css`);
  const standalone = await fetch(`${LIVE}/fonts/licensed/thmanyahsans-Regular.woff2`);
  check('licensed font files have no download address of their own', standalone.status === 404);
  if (fontSheet.status === 200) {
    await customer.waitForFunction(
      () => [...document.fonts].some((f) => f.family.includes('Thmanyah') && f.status === 'loaded'),
      null,
      { timeout: 10000 },
    );
    const css = await fontSheet.text();
    check('brand font: Thmanyah Sans is installed and applied', !/url\(\s*['"]?(\/|https?:)/.test(css));
  } else {
    const loaded = await customer.evaluate(() =>
      [...document.fonts]
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family)
        .join(','),
    );
    check(
      'brand font: not installed here — the declared fallback (Readex Pro) is in use',
      loaded.includes('Readex') && !loaded.includes('Thmanyah'),
      loaded,
    );
  }
  await shot(customer, '01-menu-ar');

  // The stepper always lists every status name, so waits look at the live status line only.
  const tracked = (text) =>
    customer.locator('.ticket-top [role="status"]', { hasText: text }).waitFor({ timeout: 15000 });
  const product = (name) =>
    customer
      .locator('article.product')
      .filter({ has: customer.locator('.product-name', { hasText: new RegExp(`^${name}$`) }) })
      .first();
  await product('لاتيه').locator('.product-open').click();
  const sheet = customer.locator('dialog.sheet[open]');
  await sheet.locator('label.opt', { hasText: 'كبير' }).click();
  await sheet
    .locator('label.opt', { hasText: 'شوفان' })
    .click()
    .catch(() => undefined);
  await shot(customer, '02-product-options');
  await axe(customer, 'product options dialog');
  const unitText = await sheet.locator('.sheet-foot .btn.primary').innerText();
  await sheet.locator('.sheet-foot .btn.primary').click();
  await product('برجر كلاسيك').locator('.product-open').click();
  await customer.locator('dialog.sheet[open] .sheet-foot .btn.primary').click();
  check('options change the price shown on the button', /2[0-9]/.test(unitText), unitText);

  await customer.locator('.cartbar a').click();
  await customer.locator('.totals .total').waitFor();
  await customer.locator('a.btn.primary[href="/checkout"]').waitFor();
  await axe(customer, 'cart');
  await shot(customer, '03-cart');
  const cartTotal = await customer.locator('.totals .total .num').innerText();
  await customer.locator('a.btn.primary[href="/checkout"]').click();
  await customer.locator('input[autocomplete="name"]').fill('رنا');
  await customer.locator('input[type="tel"]').fill('050-123 4567');
  await seen(customer, 'استلام من المحل — سفري');
  check(
    'checkout shows the pickup address and that it is a demo address',
    (await customer.getByText('شارع المثال 12').count()) > 0 &&
      (await customer.getByText('عنوان تجريبي').count()) > 0,
  );
  await axe(customer, 'checkout');
  await shot(customer, '04-checkout');
  await customer.locator('button[type="submit"]').dblclick(); // an impatient double tap
  await customer.waitForURL(/\/t\//);
  await customer.locator('.ticket-code').waitFor();
  const code = (await customer.locator('.ticket-code').innerText()).trim();
  const pickupCode = (await customer.locator('.pickup-digits').innerText()).trim();
  check(
    'order saved: number and 4-digit pickup code are shown',
    code === '1001' && /^\d{4}$/.test(pickupCode),
    `${code} / ${pickupCode}`,
  );
  await tracked('بانتظار قبول المحل');
  await shot(customer, '05-tracking-pending');

  const dev = client(LIVE);
  await dev('/api/staff/login', { demo: 'dev@mawqid.demo' });
  let status = (await dev('/api/dev/status')).body;
  check(
    'the double tap created exactly one order',
    status.counts.orders === 1,
    JSON.stringify(status.counts),
  );
  check(
    'the total charged equals the total shown in the cart',
    cartTotal.replace(/[^\d.]/g, '') === (status.lastOrders[0].totalMinor / 100).toString(),
    `${cartTotal} vs ${status.lastOrders[0].totalMinor}`,
  );

  // ----------------------------------------------------------------- staff ---
  step('Shop: cashier, kitchen and bar on their own screens');
  const desk = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const signIn = async (email) => {
    const page = await (await browser.newContext({ viewport: { width: 1360, height: 860 } })).newPage();
    await page.goto(`${LIVE}/staff`);
    await page.locator(`[data-demo="${email}"]`).click();
    await page.locator('main.board').waitFor();
    return page;
  };
  const cashier = await desk.newPage();
  await cashier.goto(`${LIVE}/staff`);
  await axe(cashier, 'staff sign-in');
  await cashier.locator('[data-demo="cashier@mawqid.demo"]').click();
  const card = (page) => page.locator(`article.ocard[data-order="${code}"]`);
  await card(cashier).waitFor();
  check(
    'the new order is on the cashier board, in the New column',
    (await cashier.locator('[data-col="pending"] article.ocard').count()) === 1,
  );
  check('the cashier does not see the pickup code', !(await card(cashier).innerText()).includes(pickupCode));
  await shot(cashier, '06-board-new-order');

  // A second order, placed while the board is open, must appear without a refresh.
  const second = client(LIVE);
  const menu = (await second('/api/menu')).body;
  const water = menu.products.find((p) => p.slug === 'mineral-water');
  const lines = [{ productId: water.id, qty: 1, optionIds: [] }];
  const q = (await second('/api/quote', { lines })).body.quote;
  const placed2 = await second('/api/orders', {
    lines,
    contactName: 'Second',
    contactPhone: '0521112233',
    expectedTotalMinor: q.totalMinor,
    idempotencyKey: crypto.randomUUID(),
    locale: 'en',
  });
  await cashier.locator('article.ocard[data-order="1002"]').waitFor({ timeout: 10000 });
  check('a new order appears on the board without refreshing', true);
  await cashier.locator('article.ocard[data-order="1002"]').getByRole('button', { name: 'رفض' }).click();
  await cashier.locator('dialog[open] input').fill('نفدت الكمية');
  await cashier.locator('dialog[open] button[type="submit"]').click();
  await cashier.locator('[data-col="closed"] article.ocard[data-order="1002"]').waitFor();
  check(
    'rejecting asks for a reason and the customer can read it',
    (await second(`/api/track/${placed2.body.trackingToken}`)).body.order.closedReason === 'نفدت الكمية',
  );

  await card(cashier).getByRole('button', { name: 'قبول' }).click();
  await tracked('قُبل الطلب');
  check('the customer sees "accepted" without refreshing', true);
  check(
    'an expected ready time appears after acceptance',
    /\d\d:\d\d.*\d\d:\d\d/s.test(await customer.locator('.ticket-top').innerText()),
  );
  const etaBefore = await customer.locator('.ticket-top').innerText();

  const kitchen = await signIn('kitchen@mawqid.demo');
  await card(kitchen).getByRole('button', { name: 'بدء التحضير' }).click();
  await tracked('قيد التحضير');
  check(
    'kitchen screen is filtered to its own station',
    !(await card(kitchen).innerText()).includes('لاتيه') &&
      (await card(kitchen).innerText()).includes('برجر'),
  );
  check(
    'prep staff get no accept / pay / handover buttons',
    (await kitchen.getByRole('button', { name: /قبول|تأكيد الدفع|تسليم/ }).count()) === 0,
  );

  await card(cashier).getByRole('button', { name: 'الوقت +10' }).click();
  await customer.waitForFunction(
    (before) => document.querySelector('.ticket-top')?.innerText !== before,
    etaBefore,
    { timeout: 15000 },
  );
  check('the cashier adds 10 minutes and the customer sees the new time', true);
  await shot(customer, '07-tracking-preparing');
  await axe(customer, 'order tracking');

  await customer.getByRole('button', { name: 'وصلتُ إلى المحل' }).click();
  await seen(cashier, 'الزبون وصل');
  check(
    '"I have arrived" reaches the cashier and the order is still being prepared',
    (await cashier.locator('[data-col="progress"] article.ocard').count()) === 1,
  );
  await shot(cashier, '08-board-arrived');
  await axe(cashier, 'staff board');

  await card(kitchen).getByRole('button', { name: 'جاهز من محطتي' }).click();
  await kitchen.waitForTimeout(600);
  check(
    'one finished station does not make the order ready',
    (await cashier.locator('[data-col="ready"] article.ocard').count()) === 0,
  );
  const bar = await signIn('bar@mawqid.demo');
  await card(bar).getByRole('button', { name: 'جاهز من محطتي' }).click();
  await tracked('جاهز للاستلام');
  check('the order becomes ready when the last station finishes', true);

  const display = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await display.goto(`${LIVE}/display`);
  await display.locator('.display-col.ready .display-codes span').first().waitFor();
  const screenText = await display.locator('body').innerText();
  check(
    'the public screen shows the number and no personal data',
    screenText.includes(code) &&
      !screenText.includes('رنا') &&
      !screenText.includes('050') &&
      !screenText.includes(pickupCode),
  );
  await axe(display, 'public number screen');
  await shot(display, '09-number-screen');

  await card(cashier).getByRole('button', { name: 'تسليم' }).click();
  await cashier.locator('dialog[open] input').fill(pickupCode === '0000' ? '1111' : '0000');
  await cashier.locator('dialog[open] button[type="submit"]').click();
  await seen(cashier, 'الكود غير مطابق');
  check('a wrong pickup code is refused', true);
  await cashier.locator('dialog[open] input').fill(pickupCode);
  await cashier.locator('dialog[open] button[type="submit"]').click();
  await tracked('تم التسليم');
  check('handover with the right code completes the order', true);
  check(
    'payment is still shown as unpaid after handover',
    (await customer.getByText('لم يُدفع بعد').count()) > 0,
  );
  await card(cashier).getByRole('button', { name: 'تأكيد الدفع نقدًا' }).click();
  await seen(customer, 'تم تأكيد الدفع');
  check('payment is confirmed separately by the cashier', true);
  await shot(customer, '10-tracking-done');

  status = (await dev('/api/dev/status')).body;
  check(
    'the server stored: 2 orders, none open',
    status.counts.orders === 2 && status.counts.open_orders === 0,
    JSON.stringify(status.counts),
  );

  step('Manager screen');
  const managerPage = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  await managerPage.goto(`${LIVE}/staff`);
  await managerPage.locator('[data-demo="manager@mawqid.demo"]').click();
  await managerPage.locator('main.board').waitFor();
  await managerPage.goto(`${LIVE}/staff/manage`);
  await managerPage.locator('.tiles .tile').first().waitFor();
  const tiles = await managerPage.locator('.tiles').innerText();
  check(
    'the dashboard counts come from stored orders',
    /\b1\b/.test(tiles) && tiles.includes('سُلّمت'),
    tiles.replace(/\n/g, ' '),
  );
  await axe(managerPage, 'manager screen');
  await shot(managerPage, '11-manage');

  // ---------------------------------------------------------- shop settings ---
  step('Shop settings: the manager edits a discount code, the weekly hours and a holiday');
  {
    await managerPage.goto(`${LIVE}/staff/settings`);
    await managerPage.locator('.set-day').first().waitFor();
    await axe(managerPage, 'shop settings');
    await shot(managerPage, '18-settings-hours');

    // A discount code, typed in lower case on purpose.
    await managerPage.getByRole('button', { name: 'كود جديد' }).click();
    const form = managerPage.locator('dialog[open]');
    await form.getByLabel('الكود').fill('e2e20');
    await form.getByLabel('النسبة (%)').fill('20');
    await axe(managerPage, 'discount code form');
    await shot(managerPage, '19-settings-coupon-form');
    await form.getByRole('button', { name: 'احفظ الكود' }).click();
    const row = managerPage.locator('[data-coupon="E2E20"]');
    await row.waitFor();
    check(
      'a new discount code is stored in capitals and listed as working',
      (await row.innerText()).includes('يعمل الآن'),
    );

    // A shopper who has never seen the settings screen gets the discount from the server.
    const shopper = client(LIVE);
    const item = (await shopper('/api/menu')).body.products.find(
      (p) => p.isAvailable && p.groupIds.length === 0,
    );
    const cart = { lines: [{ productId: item.id, qty: 5, optionIds: [] }], couponCode: 'e2e20' };
    const withCode = (await shopper('/api/quote', cart)).body.quote;
    check(
      'the new code gives 20% in a customer cart',
      withCode.couponCode === 'E2E20' &&
        withCode.couponDiscountMinor === Math.floor(withCode.subtotalMinor * 0.2) &&
        withCode.issues.length === 0,
      JSON.stringify({
        code: withCode.couponCode,
        off: withCode.couponDiscountMinor,
        issues: withCode.issues,
      }),
    );

    // Switch it off again from the same screen.
    await row.getByRole('button', { name: 'تعديل E2E20' }).click();
    await managerPage.locator('dialog[open]').getByRole('switch').uncheck();
    await managerPage.locator('dialog[open]').getByRole('button', { name: 'احفظ الكود' }).click();
    await managerPage.locator('[data-coupon="E2E20"].off').waitFor();
    const refused = (await shopper('/api/quote', cart)).body.quote;
    check(
      'a code that was switched off is refused in the cart',
      refused.issues.some((i) => i.code === 'coupon_invalid') && refused.couponDiscountMinor === 0,
    );

    // Weekly hours: change a day three days from now, so the run itself is not affected.
    // API calls made with a page's own session, so the run does not sign in again and again
    // (sign-in is rate-limited per address, as it should be).
    const sessionOf = (page) => async (path, body) => {
      const res =
        body === undefined
          ? await page.request.get(LIVE + path)
          : await page.request.post(LIVE + path, { data: body, headers: { 'x-olp-client': 'web' } });
      return { status: res.status(), body: await res.json() };
    };
    const boss = sessionOf(managerPage);
    const loaded = (await boss('/api/staff/settings')).body;
    const target = loaded.preview[3];
    const dayRow = managerPage.locator(`.set-day[data-day="${target.weekday}"]`);
    await dayRow.locator('input[type="time"]').first().fill('10:15');
    await seen(managerPage, 'تغييرات غير محفوظة');
    await managerPage.getByRole('button', { name: 'احفظ ساعات العمل' }).click();
    await managerPage.locator(`.set-prev[data-date="${target.date}"]`, { hasText: '10:15' }).waitFor();
    check('saved opening hours show up in the seven-day preview', true);
    const stored = (await boss('/api/staff/settings')).body;
    check(
      'the server stored the new opening time',
      stored.week.days[target.weekday][0].opens === '10:15' &&
        stored.week.signature !== loaded.week.signature,
    );
    const late = await boss('/api/staff/settings', {
      action: 'hours.save',
      signature: loaded.week.signature,
      days: loaded.week.days,
    });
    check(
      'a second screen with the old week cannot overwrite the new one',
      late.status === 409 && late.body.error.code === 'stale_settings',
    );

    // Two periods that overlap are explained, not saved.
    await dayRow.getByRole('button', { name: /أضف فترة/ }).click();
    await dayRow.locator('input[type="time"]').nth(2).fill('12:00');
    await dayRow.locator('input[type="time"]').nth(3).fill('15:00');
    await managerPage.getByRole('button', { name: 'احفظ ساعات العمل' }).click();
    await seen(managerPage, 'فترتان متداخلتان');
    check(
      'overlapping periods are refused with the day named',
      (await boss('/api/staff/settings')).body.week.signature === stored.week.signature,
    );
    await managerPage.getByRole('button', { name: 'تراجع' }).click();

    // A holiday four days from now.
    const holiday = loaded.preview[4].date;
    await managerPage.getByLabel('التاريخ').fill(holiday);
    await managerPage.getByLabel(/ملاحظة/).fill('عطلة');
    await managerPage.getByRole('button', { name: 'أضف الاستثناء' }).click();
    await managerPage.locator(`[data-exception="${holiday}"]`).waitFor();
    const cell = managerPage.locator(`.set-prev[data-date="${holiday}"]`);
    await cell.locator('.tag.bad').waitFor();
    check(
      'a holiday shows as closed, marked as an exception, in the preview',
      (await cell.innerText()).includes('استثناء') && (await cell.innerText()).includes('مغلق'),
    );
    await managerPage.locator('#set-exceptions').scrollIntoViewIfNeeded();
    await axe(managerPage, 'shop settings with an exception');
    await shot(managerPage, '20-settings-exceptions-coupons');
    await managerPage.getByRole('button', { name: `احذف استثناء ${holiday}` }).click();
    await managerPage.locator(`[data-exception="${holiday}"]`).waitFor({ state: 'detached' });
    check(
      'removing the holiday restores the weekly hours for that date',
      (await boss('/api/staff/settings')).body.preview[4].intervals.length > 0,
    );

    const log = (await boss('/api/staff/manage')).body.log.map((l) => l.action);
    check(
      'every settings change is in the change log',
      ['coupon.create', 'coupon.update', 'hours.weekly', 'hours.exception', 'hours.exception_removed'].every(
        (a) => log.includes(a),
      ),
      log.join(','),
    );

    const till = sessionOf(cashier);
    check(
      'a cashier cannot read or change the settings',
      (await till('/api/staff/settings')).status === 403 &&
        (await till('/api/staff/settings', { action: 'exception.delete', date: holiday })).status === 403,
    );

    // The same screen on a phone, in English.
    const pocket = await (
      await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        storageState: await managerPage.context().storageState(),
      })
    ).newPage();
    await pocket.goto(`${LIVE}/staff/settings`);
    await pocket.locator('.set-day').first().waitFor();
    const sideways = await pocket.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('settings fit a phone without sideways scrolling', sideways <= 1, `overflow ${sideways}px`);
    await pocket.getByRole('button', { name: 'English' }).click();
    await seen(pocket, 'Weekly opening hours');
    check(
      'settings are complete in English, left-to-right',
      (await pocket.getAttribute('html', 'dir')) === 'ltr' &&
        (await pocket.getByText('Discount codes').count()) > 0,
    );
    await axe(pocket, 'shop settings (phone, English)');
    await shot(pocket, '21-settings-phone-en');
    await pocket.context().close();
  }

  // --------------------------------------------------------- staff accounts ---
  step('Staff accounts: a manager creates a cashier → temporary password → own password → switched off');
  {
    await managerPage.goto(`${LIVE}/staff/team`);
    await managerPage.locator('[data-member]').first().waitFor();
    await axe(managerPage, 'staff accounts');
    check(
      'a manager can manage the cashier but gets no controls for the owner',
      (await managerPage.locator('[data-member="owner@mawqid.demo"] button').count()) === 0 &&
        (await managerPage.locator('[data-member="cashier@mawqid.demo"] button').count()) === 2,
    );

    await managerPage.getByRole('button', { name: 'موظف جديد' }).click();
    const form = managerPage.locator('dialog[open]');
    await form.getByLabel('الاسم الكامل').fill('دانا سعيد');
    await form.getByLabel('البريد الإلكتروني').fill('Dana@Shop.Example');
    check(
      'a manager is offered the cashier and prep roles only',
      (await form.getByLabel('الدور').locator('option').allInnerTexts()).join() === 'كاشير,تحضير',
    );
    await form.getByLabel('الدور').selectOption('cashier');
    await axe(managerPage, 'new staff form');
    await form.getByRole('button', { name: 'أنشئ الحساب' }).click();
    const secret = managerPage.locator('[data-testid="temporary-password"]');
    await secret.waitFor();
    const temporary = (await secret.innerText()).trim();
    check(
      'a temporary password is shown after creating the account',
      /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(temporary),
    );
    await axe(managerPage, 'temporary password dialog');
    await managerPage.getByRole('button', { name: 'سلّمتُها' }).click();
    const row = managerPage.locator('[data-member="dana@shop.example"]');
    await row.waitFor();
    const listed = await managerPage.request.get(`${LIVE}/api/staff/team`);
    check(
      'the account is listed as waiting for its own password, and the temporary one cannot be read again',
      (await row.innerText()).includes('لم يختر كلمة مروره بعد') &&
        !(await listed.text()).includes(temporary) &&
        !(await managerPage.content()).includes(temporary),
    );
    await shot(managerPage, '22-staff-accounts');

    // The new cashier signs in on her own phone.
    const pocket = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const dana = await pocket.newPage();
    await dana.goto(`${LIVE}/staff`);
    await dana.getByLabel('البريد الإلكتروني').fill('dana@shop.example');
    await dana.getByLabel('كلمة المرور', { exact: true }).fill(temporary);
    await dana.getByRole('button', { name: 'دخول', exact: true }).click();
    await seen(dana, 'اختر كلمة مرورك');
    const blocked = await dana.request.get(`${LIVE}/api/staff/orders`);
    check(
      'with a temporary password the server refuses everything but the password change',
      blocked.status() === 403 && (await blocked.json()).error.code === 'password_change_required',
    );
    await axe(dana, 'choose your password');
    await shot(dana, '23-choose-password');
    const own = 'قهوة الصباح تبدأ في 9';
    await dana.getByLabel('كلمة المرور المؤقتة').fill(temporary);
    await dana.getByLabel('كلمة المرور الجديدة').fill(own);
    await dana.getByLabel('أعد كتابة الجديدة').fill(own);
    await dana.getByRole('button', { name: 'احفظ كلمة المرور' }).click();
    await dana.locator('main.board').waitFor();
    check(
      'after choosing her own password the cashier reaches the order board',
      (await dana.request.get(`${LIVE}/api/staff/orders`)).status() === 200,
    );
    check(
      'a cashier is not offered the staff, menu or settings screens',
      (await dana.getByRole('link', { name: /الموظفون|المنيو|الإعدادات/ }).count()) === 0 &&
        (await dana.request.get(`${LIVE}/api/staff/team`)).status() === 403,
    );

    // The manager switches the account off; the phone is out on its next request.
    await row.getByRole('button', { name: /^تعديل/ }).click();
    await managerPage.locator('dialog[open]').getByRole('switch').uncheck();
    await managerPage.locator('dialog[open]').getByRole('button', { name: 'حفظ', exact: true }).click();
    await managerPage.locator('[data-member="dana@shop.example"].off').waitFor();
    check(
      'switching an account off ends its open session at once',
      (await dana.request.get(`${LIVE}/api/staff/orders`)).status() === 401,
    );
    const retry = await dana.request.post(`${LIVE}/api/staff/login`, {
      data: { email: 'dana@shop.example', password: own },
      headers: { 'x-olp-client': 'web' },
    });
    check('a switched-off account cannot sign in again', retry.status() === 401);
    const log = (await (await managerPage.request.get(`${LIVE}/api/staff/manage`)).json()).log;
    check(
      'creating and switching off are in the change log, without any password',
      ['staff.create', 'staff.update'].every((a) => log.some((l) => l.action === a)) &&
        !JSON.stringify(log).includes(temporary),
    );
    await pocket.close();
  }

  // ---------------------------------------------------------- shop identity ---
  step('Shop identity: the owner renames the shop and changes its rules → customers meet them');
  {
    const office = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const boss = await office.newPage();
    await boss.goto(`${LIVE}/staff/identity`);
    await boss.locator('[data-demo="owner@mawqid.demo"]').click();
    await boss.locator('#idn-names').waitFor();
    await axe(boss, 'shop identity');
    await shot(boss, '24-shop-identity');
    const call = async (path, body) => {
      const res =
        body === undefined
          ? await boss.request.get(LIVE + path)
          : await boss.request.post(LIVE + path, { data: body, headers: { 'x-olp-client': 'web' } });
      return { status: res.status(), body: await res.json() };
    };
    const original = (await call('/api/staff/identity')).body;
    check(
      'currency and time zone are fixed once the shop has orders',
      original.locked === true &&
        (await boss.getByLabel('رمز العملة (ISO)').isDisabled()) &&
        (await boss.getByLabel('المنطقة الزمنية (IANA)').isDisabled()) &&
        (
          await call('/api/staff/identity', {
            signature: original.signature,
            values: { ...original.values, currency: 'USD' },
          })
        ).body.error?.code === 'locked_after_orders',
    );

    await boss.getByLabel('اسم المحل بالعربية').fill('مَوقِد الجبل');
    await boss.getByLabel('أقل مدة (دقائق)').fill('12');
    await boss.getByLabel('أقصى مدة (دقائق)').fill('18');
    await boss.getByLabel('نسبة الضريبة (%)').fill('17');
    await boss.getByRole('button', { name: 'احفظ التغييرات' }).click();
    await seen(boss, 'حُفظت هوية المحل');

    const visitor = await (
      await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    ).newPage();
    await visitor.goto(LIVE);
    await visitor.locator('article.product').first().waitFor();
    check(
      'a new visitor sees the new shop name and the new preparation window',
      (await visitor.locator('.topbar .brand').innerText()).includes('مَوقِد الجبل') &&
        (await visitor.locator('.hero').innerText()).includes('12–18'),
    );
    const item = (await call('/api/menu')).body.products.find(
      (p) => p.isAvailable && p.groupIds.length === 0,
    );
    const taxed = (await call('/api/quote', { lines: [{ productId: item.id, qty: 2, optionIds: [] }] })).body
      .quote;
    check(
      'the tax rate the owner set is what the server charges',
      taxed.taxMinor > 0 && Math.abs(taxed.taxMinor - (taxed.subtotalMinor + taxed.feeMinor) * 0.17) < 1,
      JSON.stringify({ subtotal: taxed.subtotalMinor, tax: taxed.taxMinor }),
    );
    await visitor.context().close();

    const refused = await managerPage.request.get(`${LIVE}/api/staff/identity`);
    check(
      'a manager has neither the screen nor the data',
      refused.status() === 403 && (await managerPage.getByRole('link', { name: 'هوية المحل' }).count()) === 0,
    );

    const pocket = await (
      await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        storageState: await office.storageState(),
      })
    ).newPage();
    await pocket.goto(`${LIVE}/staff/identity`);
    await pocket.locator('#idn-names').waitFor();
    const sideways = await pocket.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(
      'the identity screen fits a phone without sideways scrolling',
      sideways <= 1,
      `overflow ${sideways}px`,
    );
    await axe(pocket, 'shop identity (phone)');
    await pocket.context().close();

    // Put the demo shop back as it was, so the rest of the run meets the seeded shop.
    const current = (await call('/api/staff/identity')).body;
    const restored = await call('/api/staff/identity', {
      signature: current.signature,
      values: original.values,
    });
    const meta = (await call('/api/meta')).body;
    check(
      'restoring the original values works and is logged like any other change',
      restored.body.changed.length === 4 &&
        meta.shop.nameAr === original.values.nameAr &&
        (await call('/api/staff/manage')).body.log.filter((l) => l.action === 'identity.update').length === 2,
    );
    await office.close();
  }

  // -------------------------------------------------------------- language ---
  step('English, left-to-right');
  await customer.goto(LIVE);
  await customer.locator('article.product').first().waitFor();
  await customer.getByRole('button', { name: 'English' }).click();
  await seen(customer, 'Open now');
  check(
    'switching language flips direction and text',
    (await customer.getAttribute('html', 'dir')) === 'ltr' &&
      (await customer.getByText('Classic burger').count()) > 0,
  );
  const overflow = await customer.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check('no horizontal scrolling on a phone', overflow <= 1, `overflow ${overflow}px`);
  await axe(customer, 'menu (English)');
  await shot(customer, '12-menu-en');
  await customer.reload();
  await customer.locator('article.product').first().waitFor();
  check('the language choice survives a reload', (await customer.getAttribute('html', 'lang')) === 'en');

  step('Account: phone code, then order history');
  await customer.goto(`${LIVE}/account`);
  await customer.locator('input[type="tel"]').fill('0527000001');
  await customer.locator('button[type="submit"]').click();
  const otp = (await customer.locator('[data-testid="demo-code"]').innerText()).trim();
  await customer.locator('input[autocomplete="one-time-code"]').fill(otp);
  await customer.locator('input[autocomplete="name"]').fill('Rana');
  await customer.locator('button[type="submit"]').click();
  await seen(customer, 'Points balance');
  await axe(customer, 'account');
  await shot(customer, '13-account');
  await customer.goto(`${LIVE}/orders`);
  await customer.locator('article').getByText(code, { exact: true }).waitFor();
  await customer.getByText('Notification centre', { exact: true }).click();
  await customer.locator('details[open] a').filter({ hasText: code }).first().waitFor();
  check('order events are visible in the notification centre', true);
  check('"My orders" lists the order placed from this browser', true);

  // --------------------------------------------------------------- sandbox ---
  step('Sandbox: a separate process and database');
  const devPage = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await devPage.goto(`${SANDBOX}/dev`);
  await devPage.locator('.strip.sandbox').waitFor();
  check('the sandbox carries a visible "test mode" banner', true);
  await devPage.locator('[data-demo="dev@mawqid.demo"]').click();
  await devPage.locator('[data-testid="db-name"]').waitFor();
  const sandboxDb = (await devPage.locator('[data-testid="db-name"]').innerText()).trim();
  const liveDb = status.database.name;
  check(
    'sandbox and live use different databases',
    sandboxDb !== liveDb && sandboxDb.length > 0,
    `${sandboxDb} / ${liveDb}`,
  );
  const testResponse = devPage.waitForResponse(
    (res) => res.url().endsWith('/api/dev/test-order') && res.status() === 201,
  );
  await devPage.getByRole('button', { name: 'أرسل طلب اختبار' }).click();
  const testRef = (await (await testResponse).json()).trackingToken;
  await seen(devPage, 'TEST-1001');
  check('a test order is numbered TEST-…', true);
  await shot(devPage, '14-developer-sandbox');
  await axe(devPage, 'developer console');

  const after = (await dev('/api/dev/status')).body;
  check(
    'the test order did not touch the live database',
    after.counts.orders === 2 && !after.lastOrders.some((o) => o.code.startsWith('TEST')),
  );
  check(
    'live offers no test tools, even to the developer',
    after.tools.length === 0 && (await dev('/api/dev/test-order', {})).body.error?.code === 'sandbox_only',
  );
  const crossed = await fetch(`${SANDBOX}/api/staff/orders`, {
    headers: { cookie: (await dev('/api/meta')).cookie },
  });
  check('a live staff session is not accepted by the sandbox', crossed.status === 401);
  const sandboxBoard = client(SANDBOX);
  await sandboxBoard('/api/staff/login', { demo: 'cashier@mawqid.demo' });
  const testOrders = (await sandboxBoard('/api/staff/orders')).body.orders;
  check(
    'the sandbox board shows only the test order',
    testOrders.length === 1 && testOrders[0].code === 'TEST-1001',
  );
  const payPath = '/api/track/' + testRef + '/simulate';
  const buyer = client(SANDBOX);
  check('live rejects simulated payments', (await client(LIVE)(payPath, { approve: true })).status === 403);
  check(
    'a stranger cannot simulate a payment by guessing an id',
    (await buyer('/api/track/' + testOrders[0].id + '/simulate', { approve: true })).status === 404,
  );
  check(
    'a simulated decline leaves the order unpaid',
    (await buyer(payPath, { approve: false })).body.order?.paymentStatus === 'unpaid',
  );
  const payments = await Promise.all([buyer(payPath, { approve: true }), buyer(payPath, { approve: true })]);
  check(
    'parallel approvals return the same simulated payment',
    payments.every(
      (p) => p.body.order?.paymentStatus === 'paid' && p.body.order?.paymentMethod === 'simulated',
    ),
  );
  const liveDev = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await liveDev.goto(`${LIVE}/dev`);
  await liveDev.locator('[data-demo="dev@mawqid.demo"]').click();
  await liveDev.locator('[data-testid="db-name"]').waitFor();
  check(
    'the live developer console has no "send test order" button',
    (await liveDev.getByRole('button', { name: 'أرسل طلب اختبار' }).count()) === 0,
  );
  await shot(liveDev, '15-developer-live');

  // ----------------------------------------------------------- menu editor ---
  {
    step(
      'Menu editor: the manager changes a product → the customer sees it, orders it → the shop receives it',
    );
    const office = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const editor = await office.newPage();
    await editor.goto(`${LIVE}/staff`);
    await editor.locator('[data-demo="manager@mawqid.demo"]').click();
    await editor.getByRole('link', { name: 'المنيو', exact: true }).click();
    await editor.locator('.madmin-list').waitFor();
    await axe(editor, 'menu editor');
    await shot(editor, '16-menu-editor');
    await editor.getByText('الإضافات والخيارات', { exact: true }).click();
    await editor.getByText('مجموعة إضافات جديدة', { exact: true }).click();
    const creation = editor.locator('details[open] form');
    for (const [name, value] of Object.entries({
      ar: 'نكهة خاصة',
      en: 'Custom flavour',
      ar0: 'فانيلا',
      en0: 'Vanilla',
      price0: '1.25',
    }))
      await creation.locator('input[name="' + name + '"]').fill(value);
    await creation.getByRole('button', { name: 'حفظ' }).click();
    await editor.getByRole('heading', { name: 'نكهة خاصة' }).waitFor();
    await editor.reload();
    await editor.getByText('الإضافات والخيارات', { exact: true }).click();
    await editor.getByRole('heading', { name: 'نكهة خاصة' }).waitFor();
    check('a manager-created group survives reload', true);
    await editor.getByRole('button', { name: 'الأصناف', exact: true }).click();

    await editor.getByRole('searchbox').fill('Brownie');
    check('search narrows the list to one product', (await editor.locator('.madmin-row').count()) === 1);
    await editor.locator('.madmin-row .btn').click();
    const form = editor.locator('dialog[open] .madmin-form');
    await form.waitFor();
    await axe(editor, 'menu editor form');
    await shot(editor, '17-menu-editor-form');
    await form.locator('input[lang="ar"]').fill('براوني بالجوز');
    await form.locator('input[inputmode="decimal"]').fill('19.5');
    await form.getByRole('button', { name: 'حفظ' }).click();
    await editor.locator('dialog[open]').waitFor({ state: 'detached' });
    await seen(editor, 'براوني بالجوز');
    check(
      'the saved price shows in the editor',
      ((await editor.locator('.madmin-row .madmin-price').textContent()) ?? '').includes('19.50'),
    );

    const visitor = await (
      await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
    ).newPage();
    await visitor.goto(LIVE);
    const card = visitor.locator('article.product', { hasText: 'براوني بالجوز' }).first();
    await card.waitFor();
    check(
      'the customer menu shows the new name and price',
      ((await card.locator('.price').textContent()) ?? '').includes('19.50'),
    );

    const guest = client(LIVE);
    const brownie = (await guest('/api/menu')).body.products.find((p) => p.slug === 'brownie');
    const lines = [{ productId: brownie.id, qty: 2, optionIds: [] }];
    const quoted = (await guest('/api/quote', { lines })).body.quote;
    check('the server prices the cart with the new price', quoted.subtotalMinor === 3900);
    const placed = await guest('/api/orders', {
      lines,
      contactName: 'Menu Test',
      contactPhone: '050-555 0199',
      expectedTotalMinor: quoted.totalMinor,
      idempotencyKey: crypto.randomUUID(),
      locale: 'ar',
    });
    check(
      'the order is accepted by the server',
      placed.status === 201,
      JSON.stringify(placed.body).slice(0, 200),
    );
    const lead = client(LIVE);
    await lead('/api/staff/login', { demo: 'manager@mawqid.demo' });
    const onBoard = (await lead('/api/staff/orders')).body.orders.find(
      (o) => o.code === placed.body.order.code,
    );
    check(
      'the order reaches the shop board with the edited name',
      onBoard?.items?.[0]?.nameAr === 'براوني بالجوز',
    );
    const accepted = await lead(`/api/staff/orders/${placed.body.order.id}`, { action: 'accept' });
    check('staff move it forward', accepted.status === 200);

    // The price moves again and the product is archived: the order above must not change.
    await editor.locator('.madmin-row .btn').click();
    await form.waitFor();
    // Meanwhile a second manager screen changes the same product: this save must not overwrite it.
    const menuNow = (await lead('/api/staff/menu')).body;
    const theirs = menuNow.products.find((p) => p.slug === 'brownie');
    const other = await lead('/api/staff/menu', { action: 'product.save', ...theirs, prepMinutes: 9 });
    check('a second screen saves first', other.status === 200, JSON.stringify(other.body).slice(0, 200));
    await form.locator('input[inputmode="decimal"]').fill('99');
    await form.getByRole('button', { name: 'حفظ' }).click();
    await seen(editor, 'عدّل شخص آخر هذا العنصر');
    const afterClash = (await lead('/api/staff/menu')).body.products.find((p) => p.slug === 'brownie');
    check(
      'an outdated save is refused and the newer copy is kept',
      afterClash.priceMinor === 1950 && afterClash.prepMinutes === 9,
    );
    check(
      'the form reopens on the newer copy',
      (await form.locator('input[inputmode="decimal"]').inputValue()) === '19.50',
    );
    await form.locator('input[inputmode="decimal"]').fill('23');
    await form.getByRole('button', { name: 'حفظ' }).click();
    await editor.locator('dialog[open]').waitFor({ state: 'detached' });
    check(
      'the retry on the newer copy is saved',
      ((await editor.locator('.madmin-row .madmin-price').textContent()) ?? '').includes('23'),
    );
    await editor.locator('.madmin-row .btn').click();
    await form.waitFor();
    await form.getByRole('button', { name: 'أرشفة الصنف' }).click();
    await editor.locator('dialog[open]').waitFor({ state: 'detached' });
    await editor.getByRole('button', { name: /^المؤرشفة/ }).click();
    await editor.locator('.madmin-row.off').waitFor();
    check('the archived product stays in the editor, under "Archived"', true);
    const kept = (await guest(`/api/track/${placed.body.trackingToken}`)).body.order;
    check(
      'a placed order keeps its own name, price and total',
      kept.items[0].nameAr === 'براوني بالجوز' &&
        kept.items[0].unitPriceMinor === 1950 &&
        kept.subtotalMinor === 3900,
      JSON.stringify(kept.items[0]).slice(0, 200),
    );
    check('status moved for the customer too', kept.status === 'accepted');
    check(
      'an archived product leaves the public menu',
      !(await guest('/api/menu')).body.products.some((p) => p.slug === 'brownie'),
    );
    const refused = (await guest('/api/quote', { lines })).body.quote;
    check(
      '…and can no longer be ordered',
      refused.issues.some((i) => i.code === 'product_unavailable'),
    );

    const till = client(LIVE);
    await till('/api/staff/login', { demo: 'cashier@mawqid.demo' });
    check('a cashier cannot open the menu editor API', (await till('/api/staff/menu')).status === 403);
    check(
      '…or change a price',
      (
        await till('/api/staff/menu', {
          action: 'product.archive',
          id: brownie.id,
          version: 1,
          archived: false,
        })
      ).status === 403,
    );
  }
} catch (err) {
  failures.push(`crashed: ${err.message.split('\n')[0]}`);
  console.error(err);
} finally {
  await browser.close();
}

console.log(`\n${passed} checks passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
