import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import push from 'web-push';
import { handle } from '@/server/api';
import { query } from '@/server/db';
import { acceptOrder, markReady } from '@/server/orders';
import { deliverReady, pushSettings, validEndpoint } from '@/server/push';
import { bar, cashier, cleanState, closeDb, forceOpen, line, place, resetDb } from './helpers';

const keys = push.generateVAPIDKeys();
const sub = {
  action: 'enable',
  locale: 'ar',
  endpoint: 'https://fcm.googleapis.com/fcm/send/test-only',
  keys: { p256dh: push.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
};
const call = (ref: string, body: unknown = sub) =>
  handle(
    new Request('http://shop.test/api/track/' + ref + '/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-olp-client': 'web' },
      body: JSON.stringify(body),
    }),
  );
beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  await forceOpen();
  vi.stubEnv('PUSH_ENABLED', 'true');
  vi.stubEnv('VAPID_PRIVATE_KEY', keys.privateKey);
  vi.stubEnv('VAPID_PUBLIC_KEY', keys.publicKey);
  vi.stubEnv('VAPID_SUBJECT', 'mailto:qa@example.invalid');
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(closeDb);
const order = async () => place([await line('latte', 1, ['size:Small', 'milk:Whole', 'sugar:Regular'])]);
it('denies an unrelated viewer, disabled service, untrusted endpoint and malformed keys', async () => {
  const p = await order();
  expect((await call(String(p.order.id))).status).toBe(404);
  for (const url of [
    'http://fcm.googleapis.com/x',
    'https://other.invalid/x',
    'https://fcm.googleapis.com:444/x',
  ])
    expect(validEndpoint(url)).toBe(false);
  expect((await call(p.trackingToken, { ...sub, endpoint: 'https://other.invalid/x' })).ok).toBe(false);
  expect((await call(p.trackingToken, { ...sub, keys: {} })).ok).toBe(false);
  vi.stubEnv('PUSH_ENABLED', 'false');
  expect((await call(p.trackingToken)).status).toBe(403);
  expect(await query('select * from ready_push')).toHaveLength(0);
});
it('keeps opt-ins separate for two orders on one device and encrypts only once after ready', async () => {
  const a = await order(),
    b = await order();
  for (const p of [a, a, b]) expect((await call(p.trackingToken)).ok).toBe(true);
  expect(await query('select * from ready_push')).toHaveLength(2);
  expect((await call(b.trackingToken, { ...sub, action: 'disable' })).ok).toBe(true);
  expect(await query('select * from ready_push')).toHaveLength(1);
  const send = vi.fn(async () => {});
  expect(await deliverReady(send)).toBe(false);
  await acceptOrder(await cashier(), a.order.id);
  await markReady(await bar(), a.order.id);
  const encrypted: Buffer[] = [];
  const transport = vi.fn(async (s: typeof sub, payload: string) => {
    expect(Object.keys(JSON.parse(payload))).toEqual(['locale', 'tag']);
    encrypted.push(push.generateRequestDetails(s, payload, { vapidDetails: pushSettings()! }).body as Buffer);
  });
  const dispatch = () => deliverReady((s, payload) => transport({ ...sub, ...s }, payload));
  await Promise.all([dispatch(), dispatch()]);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(encrypted[0]?.length).toBeGreaterThan(32);
  expect(await dispatch()).toBe(false);
  expect((await call(a.trackingToken)).status).toBe(409);
});
it('backs off transient failures and retires stale subscriptions', async () => {
  const p = await order();
  await call(p.trackingToken);
  await acceptOrder(await cashier(), p.order.id);
  await markReady(await bar(), p.order.id);
  expect(
    await deliverReady(async () => {
      throw { statusCode: 503 };
    }),
  ).toBe(true);
  expect(await deliverReady(async () => {})).toBe(false);
  await query('update ready_push set next_attempt=now()');
  await deliverReady(async () => {
    throw { statusCode: 410 };
  });
  expect(await query('select * from ready_push')).toHaveLength(0);
});
