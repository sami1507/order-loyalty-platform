import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import type { OrderStatus } from '@/shared/types';
import {
  customerAccount,
  customerIdFromToken,
  customerLogout,
  normalizePhone,
  requestOtp,
  requireOwnPassword,
  staffCtx,
  staffDemoLogin,
  staffFromToken,
  staffLogin,
  staffLogout,
  verifyOtp,
} from './auth';
import { pushBody, pushSettings, setReadyPush } from './push';
import { config } from './config';
import { one, pool, query, type Claims } from './db';
import { AppError, forbidden, notFound, unauthorized } from './errors';
import { sseResponse } from './events';
import {
  clearOverride,
  manageOverview,
  overrideHours,
  pauseOrders,
  resumeOrders,
  setProductAvailability,
} from './manage';
import { saveIdentity, SHOP_KINDS, shopIdentity } from './identity';
import { getMenu } from './menu';
import { digest } from './security';
import {
  archiveProduct,
  createGroup,
  moveCategory,
  menuAdmin,
  saveCategory,
  saveOption,
  saveProduct,
} from './menuAdmin';
import {
  asSettingsError,
  deleteException,
  saveCoupon,
  saveException,
  saveWeek,
  shopSettings,
} from './shopSettings';
import {
  changeOwnPassword,
  createMember,
  MIN_PASSWORD,
  resetMemberPassword,
  teamOverview,
  updateMember,
} from './team';
import {
  acceptOrder,
  adjustEta,
  cancelByCustomer,
  cancelOrder,
  completeOrder,
  confirmPayment,
  displayBoard,
  markArrived,
  notifications,
  rateOrder,
  simulatePayment,
  markReady,
  myOrders,
  orderIdForToken,
  placeOrder,
  rejectOrder,
  staffBoard,
  staffOrder,
  startOrder,
  trackedOrder,
} from './orders';
import { quoteCart } from './pricing';
import { defaultBranch, openState, shopInfo } from './shop';

// Cookies on localhost are shared between ports, so the live and sandbox
// servers must not use the same names.
export const COOKIES = {
  staff: `olp_${config.appEnv}_staff`,
  customer: `olp_${config.appEnv}_customer`,
  guest: `olp_${config.appEnv}_guest`,
} as const;

interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  cookies: Map<string, string>;
  setCookie: (name: string, value: string | null, maxAgeSeconds?: number) => void;
  body: <T>(schema: z.ZodType<T>) => Promise<T>;
  ip: string;
  status: number;
}
type Handler = (ctx: Ctx) => Promise<unknown>;

// ---------------------------------------------------------------- helpers ---

const buckets = new Map<string, { count: number; resetAt: number }>();
/** A small in-memory limiter for the endpoints worth brute-forcing. One process, so it is a speed bump, not a wall. */
function rateLimit(key: string, max: number, windowMs: number) {
  if (config.isTest) return;
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 5000) for (const [k, b] of buckets) if (b.resetAt < now) buckets.delete(k);
    return;
  }
  bucket.count += 1;
  if (bucket.count > max)
    throw new AppError(429, 'too_many_requests', 'Too many attempts. Please wait a little and try again.');
}

const idParam = (value: string | undefined) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw notFound('Resource');
  return id;
};

async function currentStaff(ctx: Ctx) {
  return staffCtx(await staffFromToken(ctx.cookies.get(COOKIES.staff)));
}
const currentCustomerId = (ctx: Ctx) => customerIdFromToken(ctx.cookies.get(COOKIES.customer));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The anonymous browser identity behind "my orders" for guests. */
function guestId(ctx: Ctx, create: boolean): string | null {
  const existing = ctx.cookies.get(COOKIES.guest);
  if (existing && UUID.test(existing)) return existing;
  if (!create) return null;
  const id = randomUUID();
  ctx.setCookie(COOKIES.guest, id, 60 * 60 * 24 * 180);
  return id;
}

/**
 * An order is addressed either by its tracking secret (the link the customer
 * was given) or by its id — and an id only works for the account or browser
 * that placed it. Row-level security makes that decision.
 */
async function resolveOrder(ctx: Ctx): Promise<{ claims: Claims; orderId: number }> {
  const ref = ctx.params.ref ?? '';
  if (/^\d{1,12}$/.test(ref)) {
    const claims: Claims = {
      role: 'client',
      customerId: (await currentCustomerId(ctx)) ?? undefined,
      guestId: guestId(ctx, false) ?? undefined,
    };
    const orderId = Number(ref);
    await trackedOrder(claims, orderId); // 404 unless it is theirs
    return { claims, orderId };
  }
  const orderId = await orderIdForToken(ref);
  return { claims: { role: 'client', orderId }, orderId };
}

// ---------------------------------------------------------------- schemas ---

const text = (max: number) => z.string().trim().min(1).max(max);
const reason = z.string().trim().min(3).max(200);
const linesSchema = z
  .array(
    z.object({
      productId: z.number().int().positive(),
      qty: z.number().int().min(1).max(50),
      optionIds: z.array(z.number().int().positive()).max(24),
      note: z.string().trim().max(200).optional(),
    }),
  )
  .min(1)
  .max(40);
const cartSchema = z.object({
  lines: linesSchema,
  couponCode: z.string().trim().max(40).nullish(),
  redeemPoints: z.number().int().min(0).max(1_000_000).optional(),
});
const orderSchema = cartSchema.extend({
  contactName: text(60),
  contactPhone: text(24),
  note: z.string().trim().max(300).nullish(),
  expectedTotalMinor: z.number().int().min(0),
  idempotencyKey: z.string().min(16).max(80),
  locale: z.enum(['ar', 'en']),
});
const staffActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('accept') }),
  z.object({ action: z.literal('reject'), reason }),
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('ready'), reason: reason.optional() }),
  z.object({
    action: z.literal('complete'),
    pickupCode: z.string().trim().max(8).nullish(),
    reason: reason.optional(),
  }),
  z.object({ action: z.literal('pay') }),
  z.object({ action: z.literal('cancel'), reason }),
  z.object({
    action: z.literal('eta'),
    addMinutes: z.number().int().min(1).max(60).optional(),
    minutesFromNow: z.number().int().min(1).max(180).optional(),
    reason: reason.optional(),
  }),
]);
const manageSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('pause'), reason, minutes: z.number().int().min(5).max(600).nullish() }),
  z.object({ action: z.literal('resume') }),
  z.object({
    action: z.literal('override'),
    mode: z.enum(['open', 'closed']),
    minutes: z.number().int().min(5).max(1440),
    reason,
  }),
  z.object({ action: z.literal('clear_override') }),
  z.object({
    action: z.literal('product'),
    productId: z.number().int().positive(),
    isAvailable: z.boolean(),
  }),
]);

// The menu editor. Lengths and ranges are checked here; what belongs to which shop is checked in menuAdmin.ts.
const menuName = z.string().trim().min(1).max(80);
const menuText = z
  .string()
  .trim()
  .max(400)
  .nullish()
  .transform((v) => v || null);
const menuVersion = z.number().int().positive();
const menuSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('product.save'),
      id: z.number().int().positive().optional(),
      version: menuVersion.optional(),
      nameAr: menuName,
      nameEn: menuName,
      descAr: menuText,
      descEn: menuText,
      priceMinor: z.number().int().min(0).max(1_000_000),
      categoryId: z.number().int().positive(),
      stationCode: z.string().regex(/^[a-z]{2,16}$/),
      image: z.string().max(120).nullable(),
      isAvailable: z.boolean(),
      isFeatured: z.boolean(),
      prepMinutes: z.number().int().min(0).max(120),
      stockQty: z.number().int().min(0).max(100_000).nullable(),
      maxPerOrder: z.number().int().min(1).max(50).nullable(),
      groupIds: z.array(z.number().int().positive()).max(20),
    })
    .refine((v) => v.id === undefined || v.version !== undefined, {
      path: ['version'],
      message: 'A saved product is edited by version.',
    }),
  z.object({
    action: z.literal('product.archive'),
    id: z.number().int().positive(),
    version: menuVersion,
    archived: z.boolean(),
  }),
  z.object({
    action: z.literal('group.create'),
    nameAr: menuName,
    nameEn: menuName,
    minSelect: z.number().int().min(0).max(24),
    maxSelect: z.number().int().min(1).max(24),
    options: z
      .array(
        z.object({
          nameAr: menuName,
          nameEn: menuName,
          priceDeltaMinor: z.number().int().min(0).max(100000),
        }),
      )
      .min(1)
      .max(24),
  }),
  z.object({
    action: z.literal('category.move'),
    ids: z.array(z.number().int().positive()).min(2).max(1000),
    index: z.number().int().positive(),
  }),
  z.object({
    action: z.literal('option.save'),
    id: z.number().int().positive(),
    version: menuVersion,
    nameAr: menuName,
    nameEn: menuName,
    priceDeltaMinor: z.number().int().min(-100_000).max(100_000),
    isAvailable: z.boolean(),
  }),
  z
    .object({
      action: z.literal('category.save'),
      id: z.number().int().positive().optional(),
      version: menuVersion.optional(),
      nameAr: menuName,
      nameEn: menuName,
      isVisible: z.boolean(),
    })
    .refine((v) => v.id === undefined || v.version !== undefined, {
      path: ['version'],
      message: 'A saved category is edited by version.',
    }),
]);

// ----------------------------------------------------------------- routes ---

// Shop settings. Shapes are checked here; overlaps, dates and who owns what are checked in shopSettings.ts.
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const settingsSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('coupon.save'),
      id: z.number().int().positive().optional(),
      version: z.number().int().positive().optional(),
      code: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{3,20}$/),
      kind: z.enum(['percent', 'amount']),
      value: z.number().int().min(1).max(1_000_000),
      minSubtotalMinor: z.number().int().min(0).max(1_000_000),
      maxUses: z.number().int().min(1).max(1_000_000).nullable(),
      startsOn: isoDate.nullable(),
      endsOn: isoDate.nullable(),
      isActive: z.boolean(),
    })
    .refine((v) => v.id === undefined || v.version !== undefined, {
      path: ['version'],
      message: 'A saved coupon is edited by version.',
    }),
  z.object({
    action: z.literal('hours.save'),
    signature: z.string().min(1).max(64),
    days: z.array(z.array(z.object({ opens: hhmm, closes: hhmm })).max(3)).length(7),
  }),
  z.object({
    action: z.literal('exception.save'),
    date: isoDate,
    isClosed: z.boolean(),
    opens: hhmm.nullable(),
    closes: hhmm.nullable(),
    note: z
      .string()
      .trim()
      .max(120)
      .nullish()
      .transform((v) => v || null),
  }),
  z.object({ action: z.literal('exception.delete'), date: isoDate }),
]);

// Staff accounts. Who may manage whom is decided in team.ts, from the database, not from this shape.
const roleSchema = z.enum(['owner', 'manager', 'cashier', 'prep']);
const personName = z.string().trim().min(2).max(80);
const stationSchema = z.string().trim().max(16).nullable();
const teamSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('member.create'),
    email: z.email().max(120),
    fullName: personName,
    role: roleSchema,
    stationCode: stationSchema,
  }),
  z.object({
    action: z.literal('member.update'),
    id: z.number().int().positive(),
    version: z.number().int().positive(),
    fullName: personName,
    role: roleSchema,
    stationCode: stationSchema,
    isActive: z.boolean(),
  }),
  z.object({ action: z.literal('member.reset_password'), id: z.number().int().positive() }),
]);

// Shop identity. Shapes and ranges here; what may still change, and who may change it, in identity.ts.
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const identitySchema = z.object({
  signature: z.string().min(1).max(64),
  values: z.object({
    nameAr: text(60),
    nameEn: text(60),
    taglineAr: optionalText(120),
    taglineEn: optionalText(120),
    kind: z.enum(SHOP_KINDS),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/),
    timeZone: z.string().trim().min(3).max(64),
    isDemo: z.boolean(),
    branchNameAr: text(60),
    branchNameEn: text(60),
    addressAr: text(160),
    addressEn: text(160),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    phone: z
      .string()
      .trim()
      .regex(/^(\+?[0-9 ()-]{6,24})?$/)
      .nullish()
      .transform((v) => v || null),
    isDemoLocation: z.boolean(),
    basePrepMin: z.number().int().min(1).max(120),
    basePrepMax: z.number().int().min(1).max(180),
    cancelPolicyAr: optionalText(300),
    cancelPolicyEn: optionalText(300),
    serviceFeeMinor: z.number().int().min(0).max(100_000),
    taxRateBp: z.number().int().min(0).max(5000),
    loyaltyEarnPerUnit: z.number().int().min(0).max(100),
    loyaltyBlockPoints: z.number().int().min(1).max(100_000),
    loyaltyBlockValueMinor: z.number().int().min(1).max(1_000_000),
  }),
});

const routes: [method: 'GET' | 'POST', pattern: string, handler: Handler][] = [
  // ---- public -------------------------------------------------------------
  [
    'GET',
    '/api/meta',
    async (ctx) => {
      const info = await shopInfo();
      const customerId = await currentCustomerId(ctx);
      return {
        ...info,
        pushKey: pushSettings()?.publicKey ?? null,
        staff: await staffFromToken(ctx.cookies.get(COOKIES.staff)),
        account: customerId ? ((await customerAccount(customerId))?.account ?? null) : null,
        links: { live: config.liveUrl, sandbox: config.sandboxUrl },
      };
    },
  ],
  ['GET', '/api/menu', async () => getMenu((await defaultBranch()).shop_id)],
  [
    'POST',
    '/api/quote',
    async (ctx) => {
      const body = await ctx.body(cartSchema);
      const branch = await defaultBranch();
      const quote = await quoteCart(pool, branch, body.lines, {
        couponCode: body.couponCode,
        redeemPoints: body.redeemPoints,
        customerId: (await currentCustomerId(ctx)) ?? undefined,
      });
      return { quote, open: await openState(branch) };
    },
  ],
  [
    'POST',
    '/api/orders',
    async (ctx) => {
      rateLimit(`order:${ctx.ip}`, 20, 5 * 60_000);
      const body = await ctx.body(orderSchema);
      const branch = await defaultBranch();
      const result = await placeOrder({
        ...body,
        contactPhone: normalizePhone(body.contactPhone),
        customerId: await currentCustomerId(ctx),
        guestId: guestId(ctx, true)!,
        branchId: branch.id,
      });
      ctx.status = result.replayed ? 200 : 201;
      return result;
    },
  ],
  [
    'GET',
    '/api/orders',
    async (ctx) => ({
      orders: await myOrders({
        role: 'client',
        customerId: (await currentCustomerId(ctx)) ?? undefined,
        guestId: guestId(ctx, false) ?? undefined,
      }),
    }),
  ],
  [
    'GET',
    '/api/track/:ref',
    async (ctx) => {
      const { claims, orderId } = await resolveOrder(ctx);
      return { order: await trackedOrder(claims, orderId) };
    },
  ],
  [
    'GET',
    '/api/notifications',
    async (ctx) => ({
      items: await notifications({
        role: 'client',
        customerId: await currentCustomerId(ctx),
        guestId: guestId(ctx, false),
      }),
    }),
  ],
  [
    'POST',
    '/api/track/:ref/push',
    async (ctx) => {
      rateLimit('ready-push:' + ctx.ip, 60, 60000);
      const { orderId } = await resolveOrder(ctx);
      return setReadyPush(orderId, await ctx.body(pushBody));
    },
  ],
  [
    'POST',
    '/api/track/:ref/rating',
    async (ctx) => {
      const { claims, orderId } = await resolveOrder(ctx);
      const { stars } = await ctx.body(z.object({ stars: z.number().int().min(1).max(5) }));
      await rateOrder(orderId, stars);
      return { order: await trackedOrder(claims, orderId) };
    },
  ],
  [
    'POST',
    '/api/track/:ref/simulate',
    async (ctx) => {
      if (!config.isSandbox) throw forbidden('sandbox_only', 'Only available in the sandbox.');
      rateLimit('simulation:' + ctx.ip, 30, 60000);
      const { claims, orderId } = await resolveOrder(ctx);
      const { approve } = await ctx.body(z.object({ approve: z.boolean() }));
      await simulatePayment(orderId, approve);
      return { order: await trackedOrder(claims, orderId) };
    },
  ],
  [
    'POST',
    '/api/track/:ref/arrive',
    async (ctx) => {
      const { claims, orderId } = await resolveOrder(ctx);
      await markArrived(orderId);
      return { order: await trackedOrder(claims, orderId) };
    },
  ],
  [
    'POST',
    '/api/track/:ref/cancel',
    async (ctx) => {
      const { claims, orderId } = await resolveOrder(ctx);
      await cancelByCustomer(orderId);
      return { order: await trackedOrder(claims, orderId) };
    },
  ],
  [
    'GET',
    '/api/track/:ref/events',
    async (ctx) => {
      const { orderId } = await resolveOrder(ctx);
      return sseResponse(ctx.req, (ping) => ping.o === orderId, false);
    },
  ],

  // ---- customer account ---------------------------------------------------
  [
    'POST',
    '/api/account/otp',
    async (ctx) => {
      rateLimit(`otp:${ctx.ip}`, 6, 10 * 60_000);
      const body = await ctx.body(z.object({ phone: text(24) }));
      return requestOtp((await defaultBranch()).shop_id, body.phone);
    },
  ],
  [
    'POST',
    '/api/account/verify',
    async (ctx) => {
      rateLimit(`verify:${ctx.ip}`, 12, 10 * 60_000);
      const body = await ctx.body(
        z.object({
          phone: text(24),
          code: z
            .string()
            .trim()
            .regex(/^\d{6}$/),
          name: z.string().trim().max(60).default(''),
        }),
      );
      const { token, customerId } = await verifyOtp(
        (await defaultBranch()).shop_id,
        body.phone,
        body.code,
        body.name,
        guestId(ctx, false),
      );
      ctx.setCookie(COOKIES.customer, token, 60 * 60 * 24 * 90);
      return customerAccount(customerId);
    },
  ],
  [
    'GET',
    '/api/account',
    async (ctx) => {
      const customerId = await currentCustomerId(ctx);
      if (!customerId) throw unauthorized();
      return customerAccount(customerId);
    },
  ],
  [
    'POST',
    '/api/account/logout',
    async (ctx) => {
      await customerLogout(ctx.cookies.get(COOKIES.customer));
      ctx.setCookie(COOKIES.customer, null);
      return { ok: true };
    },
  ],

  // ---- staff --------------------------------------------------------------
  [
    'POST',
    '/api/staff/login',
    async (ctx) => {
      const body = await ctx.body(
        z.union([
          z.object({ email: z.email().max(120), password: z.string().min(1).max(200) }),
          z.object({ demo: z.email().max(120) }),
        ]),
      );
      // Guessing one account's password is slowed down per account; a whole shop
      // signing in from one address at shift change is not locked out by it.
      const account = ('demo' in body ? body.demo : body.email).toLowerCase();
      rateLimit(`login:${ctx.ip}`, 40, 5 * 60_000);
      rateLimit(`login:${ctx.ip}:${account}`, 10, 5 * 60_000);
      const { token, user } =
        'demo' in body ? await staffDemoLogin(body.demo) : await staffLogin(body.email, body.password);
      ctx.setCookie(COOKIES.staff, token, config.sessionTtlHours * 3600);
      return { user };
    },
  ],
  [
    'POST',
    '/api/staff/logout',
    async (ctx) => {
      await staffLogout(ctx.cookies.get(COOKIES.staff));
      ctx.setCookie(COOKIES.staff, null);
      return { ok: true };
    },
  ],
  [
    'GET',
    '/api/staff/orders',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      return { orders: await staffBoard(staff), serverTime: new Date().toISOString(), me: staff };
    },
  ],
  [
    'GET',
    '/api/staff/orders/:id',
    async (ctx) => staffOrder(await currentStaff(ctx), idParam(ctx.params.id)),
  ],
  [
    'POST',
    '/api/staff/orders/:id',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const id = idParam(ctx.params.id);
      const body = await ctx.body(staffActionSchema);
      switch (body.action) {
        case 'accept':
          await acceptOrder(staff, id);
          break;
        case 'reject':
          await rejectOrder(staff, id, body.reason);
          break;
        case 'start':
          await startOrder(staff, id);
          break;
        case 'ready':
          await markReady(staff, id, body.reason);
          break;
        case 'complete':
          await completeOrder(staff, id, body.pickupCode ?? null, body.reason);
          break;
        case 'pay':
          await confirmPayment(staff, id);
          break;
        case 'cancel':
          await cancelOrder(staff, id, body.reason);
          break;
        case 'eta':
          await adjustEta(staff, id, body);
          break;
      }
      return staffOrder(staff, id);
    },
  ],
  [
    'GET',
    '/api/staff/events',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      return sseResponse(ctx.req, (ping) => ping.b === staff.branchId, true);
    },
  ],
  ['GET', '/api/staff/manage', async (ctx) => manageOverview(await currentStaff(ctx))],
  [
    'POST',
    '/api/staff/manage',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const body = await ctx.body(manageSchema);
      switch (body.action) {
        case 'pause':
          await pauseOrders(staff, body.reason, body.minutes ?? null);
          break;
        case 'resume':
          await resumeOrders(staff);
          break;
        case 'override':
          await overrideHours(staff, body.mode, body.minutes, body.reason);
          break;
        case 'clear_override':
          await clearOverride(staff);
          break;
        case 'product':
          await setProductAvailability(staff, body.productId, body.isAvailable);
          break;
      }
      return manageOverview(staff);
    },
  ],

  // ---- the menu editor (manager and owner) ---------------------------------
  ['GET', '/api/staff/menu', async (ctx) => menuAdmin(await currentStaff(ctx))],
  [
    'POST',
    '/api/staff/menu',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const body = await ctx.body(menuSchema);
      let id: number | undefined;
      switch (body.action) {
        case 'product.save': {
          const { action: _action, ...input } = body;
          id = (await saveProduct(staff, input)).id;
          break;
        }
        case 'product.archive':
          await archiveProduct(staff, body.id, body.version, body.archived);
          break;
        case 'group.create': {
          const { action: _action, ...input } = body;
          id = (await createGroup(staff, input)).id;
          break;
        }
        case 'category.move':
          await moveCategory(staff, body.ids, body.index);
          break;
        case 'option.save': {
          const { action: _action, ...input } = body;
          await saveOption(staff, input);
          break;
        }
        case 'category.save': {
          const { action: _action, ...input } = body;
          id = (await saveCategory(staff, input)).id;
          break;
        }
      }
      return { id: id ?? null, menu: await menuAdmin(staff) };
    },
  ],

  // ---- shop identity and business rules (owner) --------------------------------
  ['GET', '/api/staff/identity', async (ctx) => shopIdentity(await currentStaff(ctx))],
  [
    'POST',
    '/api/staff/identity',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const body = await ctx.body(identitySchema);
      const { changed } = await saveIdentity(staff, body.signature, body.values);
      return { changed, identity: await shopIdentity(staff) };
    },
  ],

  // ---- staff accounts ---------------------------------------------------------
  ['GET', '/api/staff/team', async (ctx) => teamOverview(await currentStaff(ctx))],
  [
    'POST',
    '/api/staff/team',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const body = await ctx.body(teamSchema);
      // Returned once, to the person who has to hand it over. It cannot be read again.
      let temporaryPassword: string | null = null;
      switch (body.action) {
        case 'member.create': {
          const { action: _action, ...input } = body;
          temporaryPassword = (await createMember(staff, input)).temporaryPassword;
          break;
        }
        case 'member.update': {
          const { action: _action, ...input } = body;
          await updateMember(staff, input);
          break;
        }
        case 'member.reset_password':
          temporaryPassword = (await resetMemberPassword(staff, body.id)).temporaryPassword;
          break;
      }
      return { temporaryPassword, team: await teamOverview(staff) };
    },
  ],
  [
    'POST',
    '/api/staff/password',
    async (ctx) => {
      rateLimit(`password:${ctx.ip}`, 10, 10 * 60_000);
      const token = ctx.cookies.get(COOKIES.staff);
      const user = await staffFromToken(token);
      if (!user || !token) throw unauthorized();
      const body = await ctx.body(
        z.object({ current: z.string().min(1).max(200), next: z.string().min(MIN_PASSWORD).max(200) }),
      );
      await changeOwnPassword(user.id, body.current, body.next, digest(token));
      return { ok: true };
    },
  ],

  // ---- shop settings: coupons, weekly hours, dated exceptions (manager and owner) ----
  ['GET', '/api/staff/settings', async (ctx) => shopSettings(await currentStaff(ctx))],
  [
    'POST',
    '/api/staff/settings',
    async (ctx) => {
      const staff = await currentStaff(ctx);
      const body = await ctx.body(settingsSchema);
      let id: number | null = null;
      try {
        switch (body.action) {
          case 'coupon.save': {
            const { action: _action, ...input } = body;
            id = (await saveCoupon(staff, input)).id;
            break;
          }
          case 'hours.save':
            await saveWeek(staff, { signature: body.signature, days: body.days });
            break;
          case 'exception.save': {
            const { action: _action, ...input } = body;
            await saveException(staff, input);
            break;
          }
          case 'exception.delete':
            await deleteException(staff, body.date);
            break;
        }
      } catch (err) {
        throw asSettingsError(err);
      }
      return { id, settings: await shopSettings(staff) };
    },
  ],

  // ---- public "now serving" screen: order codes only ----------------------
  [
    'GET',
    '/api/display',
    async () => {
      const branch = await defaultBranch();
      return {
        ...(await displayBoard(branch.id)),
        nameAr: branch.shop_name_ar,
        nameEn: branch.shop_name_en,
        serverTime: new Date().toISOString(),
      };
    },
  ],
  [
    'GET',
    '/api/display/events',
    async (ctx) => {
      const branch = await defaultBranch();
      return sseResponse(ctx.req, (ping) => ping.b === branch.id && ping.o !== 0, false);
    },
  ],

  // ---- developer console --------------------------------------------------
  [
    'GET',
    '/api/dev/status',
    async (ctx) => {
      const user = await staffFromToken(ctx.cookies.get(COOKIES.staff));
      if (!user) throw unauthorized();
      requireOwnPassword(user);
      if (!user.isDeveloper) throw forbidden('developer_required', 'This area is for the developer account.');
      const db = await one<{ name: string; version: string; now: Date }>(
        `select current_database() as name, current_setting('server_version') as version, now()`,
      );
      const counts = await one<Record<string, number>>(
        `select (select count(*) from orders)::int as orders,
              (select count(*) from orders where status in ('pending', 'accepted', 'preparing', 'ready'))::int as open_orders,
              (select count(*) from products)::int as products, (select count(*) from customers)::int as customers,
              (select count(*) from users)::int as staff, (select count(*) from audit_log)::int as audit_entries`,
      );
      const migrations = await query<{ version: string; applied_at: Date }>(
        'select version, applied_at from schema_migrations order by version',
      );
      const last = await query<{ code: string; status: OrderStatus; placed_at: Date; total_minor: number }>(
        'select code, status, placed_at, total_minor from orders order by id desc limit 8',
      );
      return {
        env: config.appEnv,
        isSandbox: config.isSandbox,
        demoMode: config.demoMode,
        orderPrefix: config.orderPrefix,
        database: { name: db!.name, version: db!.version, serverTime: db!.now.toISOString() },
        counts,
        migrations: migrations.map((m) => ({ version: m.version, appliedAt: m.applied_at.toISOString() })),
        lastOrders: last.map((o) => ({
          code: o.code,
          status: o.status,
          placedAt: o.placed_at.toISOString(),
          totalMinor: o.total_minor,
        })),
        links: { live: config.liveUrl, sandbox: config.sandboxUrl },
        // Test tools exist in the sandbox process only; the live console is read-only.
        tools: config.isSandbox ? ['test_order'] : [],
      };
    },
  ],
  [
    'POST',
    '/api/dev/test-order',
    async (ctx) => {
      const user = await staffFromToken(ctx.cookies.get(COOKIES.staff));
      if (!user) throw unauthorized();
      requireOwnPassword(user);
      if (!user.isDeveloper) throw forbidden('developer_required', 'This area is for the developer account.');
      if (!config.isSandbox)
        throw forbidden('sandbox_only', 'Test orders can only be sent from the sandbox environment.');
      const branch = await defaultBranch();
      const menu = await getMenu(branch.shop_id);
      // Two random available products with their required choices filled in.
      const pool2 = menu.products.filter((p) => p.isAvailable && (p.stockQty === null || p.stockQty > 0));
      const picks = [...pool2].sort(() => Math.random() - 0.5).slice(0, 2);
      const lines = picks.map((p) => ({
        productId: p.id,
        qty: 1,
        optionIds: p.groupIds.flatMap((gid) => {
          const g = menu.groups.find((x) => x.id === gid)!;
          if (g.minSelect === 0) return [];
          const usable = g.options.filter((o) => o.isAvailable);
          return (
            usable.find((o) => o.isDefault)
              ? [usable.find((o) => o.isDefault)!]
              : usable.slice(0, g.minSelect)
          ).map((o) => o.id);
        }),
      }));
      const quote = await quoteCart(pool, branch, lines);
      const result = await placeOrder({
        lines,
        contactName: 'Test order',
        contactPhone: '+972500000000',
        note: 'Sent from the developer console',
        expectedTotalMinor: quote.totalMinor,
        idempotencyKey: randomUUID(),
        locale: 'en',
        guestId: randomUUID(),
        branchId: branch.id,
      });
      ctx.status = 201;
      return { code: result.order.code, trackingToken: result.trackingToken };
    },
  ],
];

const compiled = routes.map(([method, pattern, handler]) => ({
  method,
  handler,
  keys: [...pattern.matchAll(/:(\w+)/g)].map((m) => m[1]!),
  regex: new RegExp(`^${pattern.replace(/:\w+/g, '([^/]+)')}/?$`),
}));

// ------------------------------------------------------------- dispatcher ---

const json = (status: number, body: unknown, headers: Headers) => {
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers });
};

/** Every API request goes through here: routing, CSRF check, validation, and one error format. */
export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const headers = new Headers({ 'X-Request-Id': randomUUID() });
  try {
    const method = req.method.toUpperCase();
    const match = compiled.map((r) => ({ r, m: r.regex.exec(url.pathname) })).filter((x) => x.m);
    const hit = match.find((x) => x.r.method === method);
    if (!hit) {
      if (match.length > 0) throw new AppError(405, 'method_not_allowed', 'Method not allowed.');
      throw notFound('Route');
    }
    if (method !== 'GET') {
      // Browsers cannot attach a custom header to a cross-site form post, and a
      // cross-site fetch with one needs a CORS approval this API never gives.
      if (req.headers.get('x-olp-client') !== 'web') throw forbidden('csrf', 'Missing client header.');
      const origin = req.headers.get('origin');
      const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host;
      if (origin && new URL(origin).host !== host) throw forbidden('csrf', 'Cross-site request refused.');
    }
    const cookies = new Map<string, string>();
    for (const part of (req.headers.get('cookie') ?? '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) cookies.set(part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim()));
    }
    const ctx: Ctx = {
      req,
      url,
      cookies,
      status: 200,
      params: Object.fromEntries(hit.r.keys.map((k, i) => [k, decodeURIComponent(hit.m![i + 1]!)])),
      ip: (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0]!.trim(),
      setCookie(name, value, maxAge = 0) {
        const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value === null ? 0 : maxAge}`];
        if (config.isProduction && url.protocol === 'https:') attrs.push('Secure');
        headers.append(
          'Set-Cookie',
          `${name}=${value === null ? '' : encodeURIComponent(value)}; ${attrs.join('; ')}`,
        );
      },
      async body(schema) {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new AppError(400, 'invalid_json', 'The request body is not valid JSON.');
        }
        return schema.parse(raw);
      },
    };
    const result = await hit.r.handler(ctx);
    if (result instanceof Response) {
      for (const [k, v] of headers) result.headers.append(k, v);
      return result;
    }
    return json(ctx.status, result, headers);
  } catch (err) {
    if (err instanceof AppError) {
      return json(
        err.status,
        { error: { code: err.code, message: err.message, details: err.details ?? null } },
        headers,
      );
    }
    if (err instanceof ZodError) {
      return json(
        400,
        {
          error: {
            code: 'validation',
            message: 'Some fields are not valid.',
            details: { fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
          },
        },
        headers,
      );
    }
    console.error(`[api] ${req.method} ${url.pathname}`, err);
    return json(
      500,
      { error: { code: 'internal', message: 'Something went wrong on our side.', details: null } },
      headers,
    );
  }
}
