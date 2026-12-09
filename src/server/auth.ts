import type { CustomerAccount, StaffRole, StaffUser } from '@/shared/types';
import { config } from './config';
import { one, query, readAs, tx } from './db';
import { AppError, badRequest, forbidden, notFound } from './errors';
import type { StaffCtx } from './orders';
import { DEMO_STAFF } from './seed';
import { digest, newToken, numericCode, verifyPassword } from './security';

// ------------------------------------------------------------------ staff ---

const STAFF_SQL = `
  select u.id, u.email, u.full_name, u.is_developer, u.password_hash, u.must_change_password,
         m.branch_id, m.role, m.station_code
    from users u
    left join staff_memberships m on m.user_id = u.id`;

interface StaffRow {
  id: number;
  email: string;
  full_name: string;
  is_developer: boolean;
  password_hash: string;
  must_change_password: boolean;
  branch_id: number | null;
  role: StaffRole | null;
  station_code: string | null;
}
const toStaffUser = (r: StaffRow): StaffUser => ({
  id: r.id,
  email: r.email,
  fullName: r.full_name,
  isDeveloper: r.is_developer,
  branchId: r.branch_id,
  role: r.role,
  stationCode: r.station_code,
  mustChangePassword: r.must_change_password,
});

async function startStaffSession(userId: number): Promise<string> {
  const token = newToken();
  await query(
    `insert into staff_sessions (user_id, token_hash, expires_at)
     values ($1, $2, now() + make_interval(hours => $3))`,
    [userId, digest(token), config.sessionTtlHours],
  );
  await query('delete from staff_sessions where expires_at < now()');
  return token;
}

export async function staffLogin(email: string, password: string) {
  const row = await one<StaffRow>(`${STAFF_SQL} where lower(u.email) = lower($1) and u.is_active`, [
    email.trim(),
  ]);
  // One answer for "no such user" and "wrong password".
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new AppError(401, 'invalid_credentials', 'Email or password is incorrect.');
  }
  return { token: await startStaffSession(row.id), user: toStaffUser(row) };
}

/** One-click sign-in for the seeded demo accounts; exists only when DEMO_MODE=true. */
export async function staffDemoLogin(email: string) {
  if (!config.demoMode) throw notFound('Route');
  // Only the seeded demo accounts — never an account somebody created in the app,
  // whatever its address looks like.
  if (!DEMO_STAFF.some((demo) => demo.email === email)) throw notFound('Demo account');
  const row = await one<StaffRow>(`${STAFF_SQL} where u.email = $1 and u.is_active`, [email]);
  if (!row) throw notFound('Demo account');
  return { token: await startStaffSession(row.id), user: toStaffUser(row) };
}

export async function staffFromToken(token: string | undefined): Promise<StaffUser | null> {
  if (!token) return null;
  const row = await one<StaffRow>(
    `${STAFF_SQL}
       join staff_sessions s on s.user_id = u.id
      where s.token_hash = $1 and s.expires_at > now() and u.is_active`,
    [digest(token)],
  );
  return row ? toStaffUser(row) : null;
}

export async function staffLogout(token: string | undefined) {
  if (token) await query('delete from staff_sessions where token_hash = $1', [digest(token)]);
}

/** Staff actions need a branch membership; a developer account without one cannot operate a shop. */
/** A temporary password opens exactly one door: the one where it is replaced. */
export function requireOwnPassword(user: StaffUser) {
  if (user.mustChangePassword) {
    throw forbidden('password_change_required', 'Choose your own password before continuing.');
  }
}

export function staffCtx(user: StaffUser | null): StaffCtx {
  if (!user) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
  requireOwnPassword(user);
  if (!user.branchId || !user.role)
    throw forbidden('no_membership', 'This account is not a member of any branch.');
  return { userId: user.id, branchId: user.branchId, role: user.role, stationCode: user.stationCode };
}

// -------------------------------------------------------------- customers ---

/** "050-123 4567" → "+972501234567". Numbers already in international form are kept. */
export function normalizePhone(input: string): string {
  const digits = input.replace(/[^\d+]/g, '');
  const phone = digits.startsWith('+')
    ? digits
    : digits.startsWith('0')
      ? `+972${digits.slice(1)}`
      : `+${digits}`;
  if (!/^\+[0-9]{8,15}$/.test(phone)) throw badRequest('invalid_phone', 'Enter a valid phone number.');
  return phone;
}

/**
 * Send a one-time code to prove the phone number is the customer's.
 * No SMS provider is integrated: in demo mode the code is returned so the page
 * can show it (clearly labelled); otherwise the request is refused, honestly.
 */
export async function requestOtp(shopId: number, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (!config.demoMode) {
    throw new AppError(
      503,
      'otp_unavailable',
      'Phone verification is not connected to a message provider yet.',
    );
  }
  const recent = await one<{ n: number }>(
    `select count(*) as n from otp_codes where shop_id = $1 and phone = $2 and created_at > now() - interval '10 minutes'`,
    [shopId, phone],
  );
  if (recent!.n >= 3)
    throw new AppError(429, 'too_many_attempts', 'Too many codes requested. Try again later.');
  const code = numericCode(6);
  await query(
    `insert into otp_codes (shop_id, phone, code_hash, expires_at)
     values ($1, $2, $3, now() + interval '10 minutes')`,
    [shopId, phone, digest(`${phone}:${code}`)],
  );
  return { phone, demoCode: code };
}

/**
 * Check the code and sign the customer in. Orders this browser placed as a
 * guest and that are still open are attached to the account: the guest cookie
 * plus the verified phone are the proof of ownership — a phone number typed
 * into an order is not.
 */
export async function verifyOtp(
  shopId: number,
  rawPhone: string,
  code: string,
  name: string,
  guestId: string | null,
) {
  const phone = normalizePhone(rawPhone);
  const result = await tx(async (db) => {
    const otp = await one<{ id: number; code_hash: string; attempts: number }>(
      `select id, code_hash, attempts from otp_codes
        where shop_id = $1 and phone = $2 and consumed_at is null and expires_at > now()
        order by created_at desc limit 1 for update`,
      [shopId, phone],
      db,
    );
    if (!otp || otp.attempts >= 5) return null;
    if (otp.code_hash !== digest(`${phone}:${code}`)) {
      // The failed attempt is recorded and committed; the error is raised afterwards.
      await db.query('update otp_codes set attempts = attempts + 1 where id = $1', [otp.id]);
      return null;
    }
    await db.query('update otp_codes set consumed_at = now() where id = $1', [otp.id]);
    const customer = await one<{ id: number }>(
      `insert into customers (shop_id, phone, name) values ($1, $2, $3)
       on conflict (shop_id, phone) do update set name = excluded.name
       returning id`,
      [shopId, phone, name.trim() || phone],
      db,
    );
    await db.query('insert into loyalty_accounts (customer_id) values ($1) on conflict do nothing', [
      customer!.id,
    ]);
    if (guestId) {
      await db.query(
        `update orders set customer_id = $1
          where guest_id = $2 and customer_id is null and status in ('pending', 'accepted', 'preparing', 'ready')`,
        [customer!.id, guestId],
      );
    }
    const token = newToken();
    await db.query(
      `insert into customer_sessions (customer_id, token_hash, expires_at)
       values ($1, $2, now() + interval '90 days')`,
      [customer!.id, digest(token)],
    );
    return { token, customerId: customer!.id };
  });
  if (!result) throw new AppError(401, 'invalid_code', 'The code is wrong or has expired.');
  return result;
}

export async function customerIdFromToken(token: string | undefined): Promise<number | null> {
  if (!token) return null;
  const row = await one<{ customer_id: number }>(
    'select customer_id from customer_sessions where token_hash = $1 and expires_at > now()',
    [digest(token)],
  );
  return row?.customer_id ?? null;
}

export async function customerLogout(token: string | undefined) {
  if (token) await query('delete from customer_sessions where token_hash = $1', [digest(token)]);
}

/** The customer's own profile and wallet, read through row-level security. */
export async function customerAccount(customerId: number) {
  return readAs({ role: 'client', customerId }, async (db) => {
    const row = await one<{ id: number; name: string; phone: string; balance: number; reserved: number }>(
      `select c.id, c.name, c.phone, coalesce(a.balance, 0) as balance, coalesce(a.reserved, 0) as reserved
         from customers c left join loyalty_accounts a on a.customer_id = c.id`,
      [],
      db,
    );
    if (!row) return null;
    const ledger = await query<{
      id: number;
      kind: string;
      points: number;
      note: string | null;
      created_at: Date;
      order_id: number | null;
    }>(
      'select id, kind, points, note, created_at, order_id from loyalty_ledger order by created_at desc, id desc limit 30',
      [],
      db,
    );
    const account: CustomerAccount = {
      id: row.id,
      name: row.name,
      phone: row.phone,
      points: row.balance - row.reserved,
      reservedPoints: row.reserved,
    };
    return {
      account,
      ledger: ledger.map((l) => ({
        id: l.id,
        kind: l.kind,
        points: l.points,
        note: l.note,
        createdAt: l.created_at.toISOString(),
        orderId: l.order_id,
      })),
    };
  });
}
