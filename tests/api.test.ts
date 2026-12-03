import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '@/server/api';
import { query } from '@/server/db';
import { cleanState, closeDb, forceOpen, line, PASSWORD, quote, resetDb } from './helpers';

beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  await forceOpen();
});
afterAll(closeDb);

/** A browser, as far as the API can tell: it keeps cookies and sends the client header. */
class Browser {
  private jar = new Map<string, string>();
  async call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers: Record<string, string> = { 'x-olp-client': 'web' },
  ) {
    const res = await handle(
      new Request(`http://shop.test${path}`, {
        method,
        headers: {
          ...(method === 'POST' ? { 'content-type': 'application/json', ...headers } : {}),
          cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      if (value) this.jar.set(name!, value);
      else this.jar.delete(name!);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any, setCookies: res.headers.getSetCookie() };
  }
  get = (path: string) => this.call('GET', path);
  post = (path: string, body: unknown = {}) => this.call('POST', path, body);
}

async function signedIn(email: string) {
  const b = new Browser();
  expect((await b.post('/api/staff/login', { email, password: PASSWORD })).status).toBe(200);
  return b;
}

async function checkout(b: Browser, overrides: Record<string, unknown> = {}) {
  const lines = [
    await line('classic-burger', 1, ['doneness:Medium']),
    await line('latte', 1, ['size:Small', 'milk:Whole', 'sugar:Regular']),
  ];
  const { body } = await b.post('/api/quote', { lines });
  return b.post('/api/orders', {
    lines,
    contactName: 'Rana',
    contactPhone: '050-123 4567',
    expectedTotalMinor: body.quote.totalMinor,
    idempotencyKey: randomUUID(),
    locale: 'ar',
    ...overrides,
  });
}

describe('the whole journey over HTTP, with separate browsers', () => {
  it('customer orders → cashier accepts → kitchen and bar prepare → time is moved → arrival → handover → payment → points once', async () => {
    const customer = new Browser();
    const meta = await customer.get('/api/meta');
    expect(meta.body).toMatchObject({
      env: 'live',
      shop: { currency: 'ILS', timeZone: 'Asia/Jerusalem' },
      open: { isOpen: true, acceptingOrders: true },
      staff: null,
      account: null,
    });
    const menu = (await customer.get('/api/menu')).body;
    expect(menu.products).toHaveLength(32);
    // Every product's option groups must resolve to groups the menu actually carries.
    const groupIds = new Set(menu.groups.map((g: { id: number }) => g.id));
    const latte = menu.products.find((p: { slug: string }) => p.slug === 'latte');
    expect(latte.groupIds.length).toBeGreaterThan(0);
    expect(
      menu.products.every((p: { groupIds: number[] }) => p.groupIds.every((id) => groupIds.has(id))),
    ).toBe(true);

    // The customer signs in with a phone code first, so the order can earn points.
    const otp = await customer.post('/api/account/otp', { phone: '052-700 0001' });
    expect(otp.body.demoCode).toMatch(/^\d{6}$/);
    const account = await customer.post('/api/account/verify', {
      phone: '052-700 0001',
      code: otp.body.demoCode,
      name: 'Rana',
    });
    expect(account.body.account).toMatchObject({ name: 'Rana', points: 0 });

    const placed = await checkout(customer);
    expect(placed.status).toBe(201);
    const { order, trackingToken } = placed.body;
    expect(order).toMatchObject({
      status: 'pending',
      paymentStatus: 'unpaid',
      totalMinor: 5800,
      hasAccount: true,
    });
    expect(order.code).toBe('1001');

    const cashier = await signedIn('cashier@mawqid.demo');
    const kitchen = await signedIn('kitchen@mawqid.demo');
    const bar = await signedIn('bar@mawqid.demo');
    const board = await cashier.get('/api/staff/orders');
    expect(board.body.orders).toHaveLength(1);
    expect(board.body.orders[0]).toMatchObject({
      code: '1001',
      contactPhone: '+972501234567',
      isMember: true,
    });
    expect(JSON.stringify(board.body)).not.toContain(trackingToken);

    const act = (who: Browser, body: unknown) => who.post(`/api/staff/orders/${order.id}`, body);
    expect((await act(cashier, { action: 'accept' })).body.order.status).toBe('accepted');
    let tracked = (await customer.get(`/api/track/${trackingToken}`)).body.order;
    expect(tracked.etaTo).not.toBeNull();
    const promised = Date.parse(tracked.etaTo);

    expect((await act(kitchen, { action: 'start' })).body.order.status).toBe('preparing');
    expect((await act(cashier, { action: 'eta', addMinutes: 10 })).status).toBe(200);
    tracked = (await customer.get(`/api/track/${trackingToken}`)).body.order;
    expect(Math.round((Date.parse(tracked.etaTo) - promised) / 60000)).toBe(10); // the customer sees the new time

    expect((await customer.post(`/api/track/${trackingToken}/arrive`)).body.order.arrivedAt).not.toBeNull();
    expect((await cashier.get('/api/staff/orders')).body.orders[0]).toMatchObject({
      status: 'preparing',
      arrivedAt: expect.any(String),
    });

    expect((await act(bar, { action: 'ready' })).body.order.status).toBe('preparing'); // burger still cooking
    expect((await act(kitchen, { action: 'ready' })).body.order.status).toBe('ready');
    expect((await act(cashier, { action: 'complete', pickupCode: '' })).body.error.code).toBe(
      'wrong_pickup_code',
    );
    expect((await act(cashier, { action: 'pay' })).body.order.paymentStatus).toBe('paid');
    const done = await act(cashier, { action: 'complete', pickupCode: tracked.pickupCode });
    expect(done.body.order).toMatchObject({ status: 'completed', paymentStatus: 'paid', pointsAwarded: 58 });
    await act(cashier, { action: 'pay' }); // an extra tap changes nothing

    const wallet = (await customer.get('/api/account')).body;
    expect(wallet.account.points).toBe(58);
    expect(wallet.ledger).toEqual([expect.objectContaining({ kind: 'earn', points: 58 })]);
    expect((await customer.get('/api/orders')).body.orders.map((o: { code: string }) => o.code)).toEqual([
      '1001',
    ]);
    expect(done.body.events.map((e: { kind: string }) => e.kind)).toEqual([
      'placed',
      'accepted',
      'preparing',
      'eta_changed',
      'arrived',
      'station_ready',
      'station_ready',
      'ready',
      'paid',
      'completed',
      'points_awarded',
    ]);
  });

  it('answers a repeated submission with the same order', async () => {
    const customer = new Browser();
    const key = randomUUID();
    const first = await checkout(customer, { idempotencyKey: key });
    const again = await checkout(customer, { idempotencyKey: key });
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body.order.id).toBe(first.body.order.id);
    expect(again.body.trackingToken).toBe(first.body.trackingToken);
  });
});

describe('what the API refuses', () => {
  it('rejects writes without the client header or from another origin', async () => {
    const b = new Browser();
    const body = { email: 'cashier@mawqid.demo', password: PASSWORD };
    expect((await b.call('POST', '/api/staff/login', body, {})).body.error.code).toBe('csrf');
    const foreign = await b.call('POST', '/api/staff/login', body, {
      'x-olp-client': 'web',
      origin: 'https://evil.example',
      host: 'shop.test',
    });
    expect(foreign.status).toBe(403);
  });

  it('validates input and never trusts client prices', async () => {
    const b = new Browser();
    const bad = await b.post('/api/quote', { lines: [{ productId: 'x', qty: 0, optionIds: [] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'validation' });
    const cheap = await checkout(b, { expectedTotalMinor: 100 });
    expect(cheap.status).toBe(409);
    expect(cheap.body.error).toMatchObject({
      code: 'price_changed',
      details: { quote: { totalMinor: 5800 } },
    });
    expect((await checkout(b, { contactPhone: 'not a phone' })).body.error.code).toBe('invalid_phone');
    expect((await query('select count(*) as n from orders'))[0]!.n).toBe(0);
  });

  it("keeps one customer out of another customer's order", async () => {
    const owner = new Browser();
    const stranger = new Browser();
    const { body } = await checkout(owner);
    await checkout(stranger); // gives the stranger a guest identity of their own
    expect((await stranger.get(`/api/track/${body.order.id}`)).status).toBe(404);
    expect((await stranger.post(`/api/track/${body.order.id}/cancel`)).status).toBe(404);
    expect((await stranger.get('/api/track/not-a-real-token')).status).toBe(404);
    expect((await stranger.get('/api/orders')).body.orders).toHaveLength(1);
    expect((await owner.get(`/api/track/${body.order.id}`)).body.order.code).toBe(body.order.code);
    expect((await owner.post(`/api/track/${body.order.id}/cancel`)).body.order.status).toBe('cancelled');
  });

  it('protects staff, manager and developer areas by session and role', async () => {
    const anon = new Browser();
    for (const path of ['/api/staff/orders', '/api/staff/manage', '/api/dev/status'])
      expect((await anon.get(path)).status).toBe(401);
    expect(
      (await anon.post('/api/staff/login', { email: 'cashier@mawqid.demo', password: 'nope' })).status,
    ).toBe(401);

    const cashier = await signedIn('cashier@mawqid.demo');
    const paused = await cashier.post('/api/staff/manage', { action: 'pause', reason: 'Too busy' });
    expect(paused.body.error).toMatchObject({ code: 'role_required' });
    expect((await cashier.get('/api/dev/status')).body.error.code).toBe('developer_required');

    const dev = await signedIn('dev@mawqid.demo');
    const status = await dev.get('/api/dev/status');
    expect(status.body).toMatchObject({ env: 'live', orderPrefix: '', tools: [], counts: { products: 32 } });
    // Test tools do not exist in the live process, even for the developer.
    expect((await dev.post('/api/dev/test-order')).body.error.code).toBe('sandbox_only');
    expect((await dev.get('/api/staff/orders')).body.error.code).toBe('no_membership');

    await cashier.post('/api/staff/logout');
    expect((await cashier.get('/api/staff/orders')).status).toBe(401);
  });
});

describe('running the shop', () => {
  it('lets a manager pause orders and force the shop closed, with every change logged', async () => {
    const manager = await signedIn('manager@mawqid.demo');
    const customer = new Browser();
    let state = await manager.post('/api/staff/manage', {
      action: 'pause',
      reason: 'Kitchen is full',
      minutes: 20,
    });
    expect(state.body.open).toMatchObject({
      isOpen: true,
      acceptingOrders: false,
      pausedReason: 'Kitchen is full',
    });
    expect((await checkout(customer)).body.error).toMatchObject({ code: 'orders_paused' });
    state = await manager.post('/api/staff/manage', { action: 'resume' });
    expect(state.body.open.acceptingOrders).toBe(true);
    expect((await checkout(customer)).status).toBe(201);

    state = await manager.post('/api/staff/manage', {
      action: 'override',
      mode: 'closed',
      minutes: 30,
      reason: 'Power cut',
    });
    expect(state.body).toMatchObject({
      open: { isOpen: false, source: 'override' },
      override: { mode: 'closed', reason: 'Power cut' },
    });
    expect((await checkout(customer)).body.error.code).toBe('shop_closed');
    expect((await customer.get('/api/meta')).body.open.isOpen).toBe(false);
    expect(
      (
        await manager.post('/api/staff/manage', {
          action: 'override',
          mode: 'open',
          minutes: 60,
          reason: 'Back on',
        })
      ).body.open.isOpen,
    ).toBe(true);

    expect(state.body.summary).toMatchObject({ orders: 1, open: 1, paidMinor: 0, unpaidMinor: 5800 });
    const log = (await manager.get('/api/staff/manage')).body.log.map((l: { action: string }) => l.action);
    expect(log).toEqual(['hours.override', 'hours.override', 'branch.resume', 'branch.pause']);
  });

  it('lets the cashier mark a product sold out, which the menu and the server both respect', async () => {
    const cashier = await signedIn('cashier@mawqid.demo');
    const customer = new Browser();
    const lines = [await line('classic-burger', 1, ['doneness:Medium'])];
    const seen = await quote(lines);
    const burgerId = lines[0]!.productId;
    await cashier.post('/api/staff/manage', { action: 'product', productId: burgerId, isAvailable: false });
    const menu = (await customer.get('/api/menu')).body;
    expect(menu.products.find((p: { id: number }) => p.id === burgerId).isAvailable).toBe(false);
    const res = await customer.post('/api/orders', {
      lines,
      contactName: 'Rana',
      contactPhone: '0501234567',
      expectedTotalMinor: seen.totalMinor,
      idempotencyKey: randomUUID(),
      locale: 'en',
    });
    expect(res.body.error).toMatchObject({
      code: 'cart_changed',
      details: { issues: [expect.objectContaining({ code: 'product_unavailable' })] },
    });
  });

  it('shows the public screen codes only', async () => {
    const customer = new Browser();
    const { body } = await checkout(customer, { contactName: 'Very Private' });
    const cashier = await signedIn('cashier@mawqid.demo');
    await cashier.post(`/api/staff/orders/${body.order.id}`, { action: 'accept' });
    const display = await new Browser().get('/api/display');
    expect(display.body).toMatchObject({ preparing: ['1001'], ready: [] });
    expect(JSON.stringify(display.body)).not.toMatch(/Private|97250|pickup/i);
  });
});
