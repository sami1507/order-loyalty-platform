import { createECDH, ECDH } from 'node:crypto';
import { z } from 'zod';
import { config } from './config';
import { one, query, tx } from './db';
import { conflict, forbidden, notFound } from './errors';

// No caller-supplied network destinations outside the supported browser push services.
const services = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
export function validEndpoint(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      services.has(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname.length > 1 &&
      url.href === value
    );
  } catch {
    return false;
  }
}

const endpoint = z.string().max(1800).refine(validEndpoint);
const publicKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{87}$/)
  .refine((key) => {
    try {
      return ECDH.convertKey(Buffer.from(key, 'base64url'), 'prime256v1').length === 65;
    } catch {
      return false;
    }
  });
export const pushBody = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('enable'),
    locale: z.enum(['ar', 'en']),
    endpoint,
    keys: z.object({
      p256dh: publicKey,
      auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    }),
  }),
  z.object({ action: z.literal('check'), endpoint }),
  z.object({ action: z.literal('disable'), endpoint }),
]);

export function pushSettings() {
  const {
    PUSH_ENABLED,
    VAPID_SUBJECT: subject,
    VAPID_PUBLIC_KEY: pub,
    VAPID_PRIVATE_KEY: secret,
  } = process.env;
  if (
    config.isSandbox ||
    (config.demoMode && !config.isTest) ||
    PUSH_ENABLED !== 'true' ||
    !pub ||
    !secret ||
    !subject ||
    !/^mailto:[^\s@]+@[^\s@]+$/.test(subject)
  )
    return null;
  try {
    const ec = createECDH('prime256v1');
    ec.setPrivateKey(Buffer.from(secret, 'base64url'));
    if (ec.getPublicKey().toString('base64url') !== pub) return null;
    return { publicKey: pub, privateKey: secret, subject };
  } catch {
    return null;
  }
}

// Called only after resolveOrder has validated the tracking capability or ownership.
export async function setReadyPush(id: number, body: z.infer<typeof pushBody>) {
  if (config.isSandbox) throw forbidden('sandbox_only', 'Push is disabled here.');
  if (body.action === 'disable') {
    await query('delete from ready_push where order_id=$1 and endpoint=$2', [id, body.endpoint]);
    return { enabled: false };
  }
  if (!pushSettings()) throw forbidden('push_disabled', 'Push is not configured.');
  return tx(async (db) => {
    const order = await one('select status from orders where id=$1 for update', [id], db);
    if (!order) throw notFound('Order');
    const open = ['pending', 'accepted', 'preparing'].includes(order.status);
    const rows = await query(
      'select endpoint from ready_push where order_id=$1 and expires_at>now()',
      [id],
      db,
    );
    const existing = rows.some((r) => r.endpoint === body.endpoint);
    if (body.action === 'check') return { enabled: open && existing };
    if (!open || (!existing && rows.length >= 5))
      throw conflict('push_unavailable', 'Cannot add this notification.');
    await db.query(
      `insert into ready_push(order_id,endpoint,p256dh,auth,locale) values ($1,$2,$3,$4,$5)
   on conflict(order_id,endpoint) do update set p256dh=excluded.p256dh,auth=excluded.auth,
   locale=excluded.locale,expires_at=excluded.expires_at`,
      [id, body.endpoint, body.keys.p256dh, body.keys.auth, body.locale],
    );
    return { enabled: true };
  });
}

export type Deliver = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<unknown>;

// The committed ready state is the queue. Lease one row so another worker cannot claim it.
export async function deliverReady(send: Deliver) {
  await query(`delete from ready_push p using orders o where o.id=p.order_id and
  (p.expires_at<=now() or o.status in ('cancelled','completed','rejected') or o.ready_at < now()-interval '15 minutes')`);
  const row = await one(`update ready_push set attempts=attempts+1,next_attempt=now()+interval '1 minute'
 where id=(select p.id from ready_push p join orders o on o.id=p.order_id
 where o.status='ready' and p.next_attempt<=now() and p.expires_at>now()
 order by p.id limit 1 for update of p skip locked)
 returning id,endpoint,p256dh,auth,locale,attempts`);
  if (!row) return false;
  let remove = true;
  if (validEndpoint(row.endpoint)) {
    try {
      await send(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify({ locale: row.locale, tag: 'ready-' + row.id }),
      );
    } catch (error) {
      const status = (error as { statusCode?: number } | null)?.statusCode;
      remove = status === 404 || status === 410 || row.attempts >= 4;
      console.warn('Web Push delivery failed', status ?? 'connection', remove ? 'retired' : 'retry');
    }
  }
  if (remove) await query('delete from ready_push where id=$1', [row.id]);
  return true;
}
