import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '@/server/api';
import { staffDemoLogin } from '@/server/auth';
import { query } from '@/server/db';
import type { StaffCtx } from '@/server/orders';
import { DEMO_STAFF } from '@/server/seed';
import {
  createMember,
  resetMemberPassword,
  teamOverview,
  updateMember,
  type TeamMember,
} from '@/server/team';
import { BRANCH, cashier, cleanState, closeDb, manager, PASSWORD, resetDb, staff } from './helpers';

beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  // Back to the six seeded accounts, with their seeded roles.
  await query(`delete from users where email not like '%@mawqid.demo'`);
  await query('update users set is_active = true, must_change_password = false, version = 1');
  for (const demo of DEMO_STAFF) {
    await query('update users set full_name = $2 where email = $1', [demo.email, demo.name]);
    if (demo.role) {
      await query(
        `update staff_memberships set role = $2, station_code = $3 where user_id = (select id from users where email = $1)`,
        [demo.email, demo.role, demo.station ?? null],
      );
    }
  }
});
afterAll(closeDb);

const owner = () => staff('owner@mawqid.demo');
const rejects = (p: Promise<unknown>, code: string, status: number) =>
  expect(p).rejects.toMatchObject({ code, status });
const TEMPORARY = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;
const NEW_PASSWORD = 'a-much-better-passphrase';

async function memberOf(viewer: StaffCtx, email: string): Promise<TeamMember> {
  const found = (await teamOverview(viewer)).members.find((m) => m.email === email);
  if (!found) throw new Error(`no member ${email}`);
  return found;
}
/** The form a lead would submit for a member, with some fields changed. */
const change = (
  m: TeamMember,
  over: Partial<Pick<TeamMember, 'fullName' | 'role' | 'stationCode' | 'isActive' | 'version'>>,
) => ({
  id: m.id,
  version: m.version,
  fullName: m.fullName,
  role: m.role,
  stationCode: m.stationCode,
  isActive: m.isActive,
  ...over,
});

/** A browser, as far as the API can tell: keeps its cookie, sends the client header. */
function browser() {
  let cookie = '';
  return async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const res = await handle(
      new Request(`http://shop.test${path}`, {
        method,
        headers: {
          cookie,
          ...(method === 'POST' ? { 'content-type': 'application/json', 'x-olp-client': 'web' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    for (const c of res.headers.getSetCookie()) cookie = c.split(';')[0]!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
}
const signIn = (b: ReturnType<typeof browser>, email: string, password: string) =>
  b('POST', '/api/staff/login', { email, password });

describe('a new account', () => {
  it('gets a temporary password that opens one door only: choosing a password of its own', async () => {
    const { id, temporaryPassword } = await createMember(await owner(), {
      email: 'Lina@Shop.Example',
      fullName: 'Lina Odeh',
      role: 'cashier',
      stationCode: null,
    });
    expect(temporaryPassword).toMatch(TEMPORARY);
    expect(await memberOf(await owner(), 'lina@shop.example')).toMatchObject({
      id,
      role: 'cashier',
      stationCode: null,
      isActive: true,
      mustChangePassword: true,
      canManage: true,
      isMe: false,
    });

    const lina = browser();
    const signedIn = await signIn(lina, 'lina@shop.example', temporaryPassword);
    expect(signedIn.body.user).toMatchObject({ role: 'cashier', mustChangePassword: true });
    // Signed in, but nothing works yet — not the board, not the manager screen.
    for (const path of ['/api/staff/orders', '/api/staff/manage']) {
      const res = await lina('GET', path);
      expect([res.status, res.body.error.code]).toEqual([403, 'password_change_required']);
    }
    expect((await lina('GET', '/api/meta')).body.staff.mustChangePassword).toBe(true);

    const set = (current: string, next: string) => lina('POST', '/api/staff/password', { current, next });
    expect((await set('not-the-password', NEW_PASSWORD)).body.error).toMatchObject({
      code: 'wrong_password',
    });
    expect((await set(temporaryPassword, 'short')).status).toBe(400);
    expect((await set(temporaryPassword, temporaryPassword)).body.error.code).toBe('password_same');
    expect((await set(temporaryPassword, 'lina@shop.example')).body.error.code).toBe('password_is_email');
    expect((await set(temporaryPassword, NEW_PASSWORD)).status).toBe(200);

    expect((await lina('GET', '/api/staff/orders')).status).toBe(200);
    expect((await lina('GET', '/api/meta')).body.staff.mustChangePassword).toBe(false);
    expect((await signIn(browser(), 'lina@shop.example', temporaryPassword)).status).toBe(401);
    expect((await signIn(browser(), 'LINA@shop.example', NEW_PASSWORD)).status).toBe(200);

    // Nothing readable was kept: not in the account, not in the change log.
    const [stored] = await query<{ password_hash: string }>('select password_hash from users where id = $1', [
      id,
    ]);
    expect(stored!.password_hash).not.toContain(temporaryPassword);
    const log = await query<{ action: string; text: string }>(
      `select action, coalesce(before::text, '') || coalesce(after::text, '') || coalesce(reason, '') as text from audit_log order by id`,
    );
    expect(log.map((l) => l.action)).toEqual(['staff.create', 'staff.password_change']);
    expect(log.map((l) => l.text).join(' ')).not.toMatch(
      new RegExp(`${temporaryPassword}|${NEW_PASSWORD}|hash`),
    );
  });

  it('needs a free e-mail address, and a real station when it is for prep staff', async () => {
    const boss = await owner();
    const base = { fullName: 'Sami', role: 'cashier' as const, stationCode: null };
    await rejects(createMember(boss, { ...base, email: 'CASHIER@mawqid.demo' }), 'email_taken', 409);
    await rejects(
      createMember(boss, { ...base, email: 'p@shop.example', role: 'prep' }),
      'station_required',
      400,
    );
    await rejects(
      createMember(boss, { ...base, email: 'p@shop.example', role: 'prep', stationCode: 'garden' }),
      'station_unknown',
      400,
    );
    await createMember(boss, { ...base, email: 'p@shop.example', role: 'prep', stationCode: 'bar' });
    await createMember(boss, { ...base, email: 'c@shop.example', stationCode: 'bar' }); // a station means nothing for a cashier
    expect(await memberOf(boss, 'p@shop.example')).toMatchObject({ role: 'prep', stationCode: 'bar' });
    expect(await memberOf(boss, 'c@shop.example')).toMatchObject({ role: 'cashier', stationCode: null });
    expect((await query('select count(*)::int as n from users'))[0]!.n).toBe(8);
  });
});

describe('who may manage whom', () => {
  it('lets a manager look after cashiers and prep staff, and nobody above', async () => {
    const lead = await manager();
    const team = await teamOverview(lead);
    expect(team.assignableRoles).toEqual(['cashier', 'prep']);
    expect(Object.fromEntries(team.members.map((m) => [m.email.split('@')[0], m.canManage]))).toEqual({
      owner: false,
      manager: false,
      cashier: true,
      kitchen: true,
      bar: true,
    });
    expect(team.members.some((m) => m.email.startsWith('dev@'))).toBe(false); // not a member of the branch

    await createMember(lead, {
      email: 'new@shop.example',
      fullName: 'New Prep',
      role: 'prep',
      stationCode: 'kitchen',
    });
    await rejects(
      createMember(lead, {
        email: 'm2@shop.example',
        fullName: 'Second',
        role: 'manager',
        stationCode: null,
      }),
      'role_not_allowed',
      403,
    );
    const till = await memberOf(lead, 'cashier@mawqid.demo');
    await rejects(updateMember(lead, change(till, { role: 'manager' })), 'role_not_allowed', 403); // no promotions above their own reach
    const top = await memberOf(lead, 'owner@mawqid.demo');
    await rejects(updateMember(lead, change(top, { isActive: false })), 'role_not_allowed', 403);
    await rejects(resetMemberPassword(lead, top.id), 'role_not_allowed', 403);
    await updateMember(lead, change(till, { fullName: 'Layan O.' }));
    expect((await memberOf(lead, 'cashier@mawqid.demo')).fullName).toBe('Layan O.');

    for (const who of [await cashier(), await staff('kitchen@mawqid.demo')]) {
      await rejects(teamOverview(who), 'role_required', 403);
      await rejects(
        createMember(who, { email: 'x@shop.example', fullName: 'Nope', role: 'prep', stationCode: 'bar' }),
        'role_required',
        403,
      );
      await rejects(updateMember(who, change(till, {})), 'role_required', 403);
      await rejects(resetMemberPassword(who, till.id), 'role_required', 403);
    }
  });

  it('never lets someone change their own role or switch themselves off, and keeps the shop an owner', async () => {
    const boss = await owner();
    const me = await memberOf(boss, 'owner@mawqid.demo');
    expect(me).toMatchObject({ isMe: true, canManage: true });
    // The only owner: stepping down or leaving would lock the shop.
    await rejects(updateMember(boss, change(me, { role: 'manager' })), 'last_owner', 409);
    await rejects(updateMember(boss, change(me, { isActive: false })), 'last_owner', 409);
    await rejects(resetMemberPassword(boss, me.id), 'self_reset', 400);
    await updateMember(boss, change(me, { fullName: 'Salma K.' })); // their own name is theirs to fix

    // With a second owner there is someone left, but it is still not theirs to do to themselves.
    await updateMember(boss, change(await memberOf(boss, 'manager@mawqid.demo'), { role: 'owner' }));
    const again = await memberOf(boss, 'owner@mawqid.demo');
    await rejects(updateMember(boss, change(again, { role: 'manager' })), 'self_change', 400);
    await rejects(updateMember(boss, change(again, { isActive: false })), 'self_change', 400);

    // The other owner can do it — and then the first one's authority is gone at once.
    const second = { ...(await manager()), role: 'owner' as const };
    await updateMember(second, change(again, { role: 'cashier' }));
    const stale = boss; // a request that started while they were still the owner
    const target = await memberOf(second, 'cashier@mawqid.demo');
    await rejects(updateMember(stale, change(target, { fullName: 'Changed' })), 'role_required', 403);
    await rejects(
      createMember(stale, { email: 'x@shop.example', fullName: 'Nope', role: 'cashier', stationCode: null }),
      'role_required',
      403,
    );
    await rejects(
      updateMember(second, change(await memberOf(second, 'manager@mawqid.demo'), { isActive: false })),
      'last_owner',
      409,
    );
  });

  it('refuses a form that is out of date instead of overwriting the newer account', async () => {
    const boss = await owner();
    const till = await memberOf(boss, 'cashier@mawqid.demo');
    await updateMember(boss, change(till, { fullName: 'First save' }));
    await expect(updateMember(boss, change(till, { role: 'manager' }))).rejects.toMatchObject({
      code: 'stale_team',
      status: 409,
      details: { member: { version: 2, fullName: 'First save', role: 'cashier' } },
    });
    await rejects(updateMember(boss, { ...change(till, {}), id: 99999 }), 'not_found', 404);
  });
});

describe('switching off and resetting', () => {
  it('signs a switched-off account out at once, everywhere, until it is switched on again', async () => {
    const boss = await owner();
    const till = browser();
    expect((await signIn(till, 'cashier@mawqid.demo', PASSWORD)).status).toBe(200);
    expect((await till('GET', '/api/staff/orders')).status).toBe(200);

    await updateMember(boss, change(await memberOf(boss, 'cashier@mawqid.demo'), { isActive: false }));
    expect((await till('GET', '/api/staff/orders')).status).toBe(401); // the open session is gone
    expect((await signIn(browser(), 'cashier@mawqid.demo', PASSWORD)).body.error.code).toBe(
      'invalid_credentials',
    );
    await expect(staffDemoLogin('cashier@mawqid.demo')).rejects.toMatchObject({ status: 404 });

    await updateMember(boss, change(await memberOf(boss, 'cashier@mawqid.demo'), { isActive: true }));
    expect((await signIn(till, 'cashier@mawqid.demo', PASSWORD)).status).toBe(200);
    expect((await query(`select action from audit_log order by id`)).map((a) => a.action)).toEqual([
      'staff.update',
      'staff.update',
    ]);
  });

  it('a role change applies to the very next request of an open session', async () => {
    const boss = await owner();
    const till = browser();
    await signIn(till, 'cashier@mawqid.demo', PASSWORD);
    expect((await till('GET', '/api/staff/team')).status).toBe(403);
    await updateMember(boss, change(await memberOf(boss, 'cashier@mawqid.demo'), { role: 'manager' }));
    expect((await till('GET', '/api/staff/team')).body.assignableRoles).toEqual(['cashier', 'prep']);
    await updateMember(
      boss,
      change(await memberOf(boss, 'cashier@mawqid.demo'), { role: 'prep', stationCode: 'kitchen' }),
    );
    expect((await till('GET', '/api/staff/team')).status).toBe(403);
    expect((await till('GET', '/api/staff/orders')).body.me).toMatchObject({
      role: 'prep',
      stationCode: 'kitchen',
    });
  });

  it('a reset ends every session, kills the old password and hands out a new temporary one', async () => {
    const boss = await owner();
    const { id, temporaryPassword: first } = await createMember(boss, {
      email: 'omar@shop.example',
      fullName: 'Omar',
      role: 'cashier',
      stationCode: null,
    });
    const omar = browser();
    await signIn(omar, 'omar@shop.example', first);
    await omar('POST', '/api/staff/password', { current: first, next: NEW_PASSWORD });
    const phone = browser(); // a second device
    await signIn(phone, 'omar@shop.example', NEW_PASSWORD);

    const { temporaryPassword: second } = await resetMemberPassword(boss, id);
    expect(second).toMatch(TEMPORARY);
    expect(second).not.toBe(first);
    expect([
      (await omar('GET', '/api/staff/orders')).status,
      (await phone('GET', '/api/staff/orders')).status,
    ]).toEqual([401, 401]);
    expect((await signIn(browser(), 'omar@shop.example', NEW_PASSWORD)).status).toBe(401);
    const back = browser();
    expect((await signIn(back, 'omar@shop.example', second)).body.user.mustChangePassword).toBe(true);
    expect((await back('GET', '/api/staff/orders')).body.error.code).toBe('password_change_required');
    expect(await memberOf(boss, 'omar@shop.example')).toMatchObject({ mustChangePassword: true, version: 2 });
  });

  it('changing your own password closes your other sessions but not the one you are using', async () => {
    const { temporaryPassword } = await createMember(await owner(), {
      email: 'rami@shop.example',
      fullName: 'Rami',
      role: 'cashier',
      stationCode: null,
    });
    const laptop = browser();
    const tablet = browser();
    await signIn(laptop, 'rami@shop.example', temporaryPassword);
    await signIn(tablet, 'rami@shop.example', temporaryPassword);
    expect(
      (await laptop('POST', '/api/staff/password', { current: temporaryPassword, next: NEW_PASSWORD }))
        .status,
    ).toBe(200);
    expect((await laptop('GET', '/api/staff/orders')).status).toBe(200);
    expect((await tablet('GET', '/api/staff/orders')).status).toBe(401);
    expect(
      (await browser()('POST', '/api/staff/password', { current: 'a', next: NEW_PASSWORD })).status,
    ).toBe(401); // not signed in
  });
});

describe('demo sign-in and the API surface', () => {
  it('offers one-click sign-in for the seeded demo accounts only', async () => {
    await createMember(await owner(), {
      email: 'sneaky@anything.demo',
      fullName: 'Not seeded',
      role: 'cashier',
      stationCode: null,
    });
    await expect(staffDemoLogin('sneaky@anything.demo')).rejects.toMatchObject({ status: 404 });
    expect((await browser()('POST', '/api/staff/login', { demo: 'sneaky@anything.demo' })).status).toBe(404);
    expect((await staffDemoLogin('owner@mawqid.demo')).user.role).toBe('owner');
  });

  it('shows a temporary password once, validates input, and keeps other roles out', async () => {
    const boss = browser();
    await signIn(boss, 'owner@mawqid.demo', PASSWORD);
    const made = await boss('POST', '/api/staff/team', {
      action: 'member.create',
      email: 'huda@shop.example',
      fullName: 'Huda',
      role: 'prep',
      stationCode: 'bar',
    });
    expect(made.status).toBe(200);
    expect(made.body.temporaryPassword).toMatch(TEMPORARY);
    const listed = await boss('GET', '/api/staff/team');
    expect(JSON.stringify(listed.body)).not.toContain(made.body.temporaryPassword);
    const huda = listed.body.members.find((m: TeamMember) => m.email === 'huda@shop.example');
    expect(huda).toMatchObject({ role: 'prep', stationCode: 'bar', mustChangePassword: true });

    const saved = await boss('POST', '/api/staff/team', {
      action: 'member.update',
      ...change(huda, { fullName: 'Huda N.' }),
    });
    expect([
      saved.body.temporaryPassword,
      saved.body.team.members.find((m: TeamMember) => m.id === huda.id).fullName,
    ]).toEqual([null, 'Huda N.']);
    const reset = await boss('POST', '/api/staff/team', { action: 'member.reset_password', id: huda.id });
    expect(reset.body.temporaryPassword).toMatch(TEMPORARY);

    const bad = [
      { action: 'member.create', email: 'not-an-email', fullName: 'X Y', role: 'cashier', stationCode: null },
      { action: 'member.create', email: 'a@b.example', fullName: 'X', role: 'cashier', stationCode: null },
      { action: 'member.create', email: 'a@b.example', fullName: 'X Y', role: 'admin', stationCode: null },
      {
        action: 'member.update',
        id: huda.id,
        fullName: 'No version',
        role: 'prep',
        stationCode: 'bar',
        isActive: true,
      },
      { action: 'member.delete', id: huda.id },
    ];
    for (const body of bad) expect((await boss('POST', '/api/staff/team', body)).status).toBe(400);

    expect((await browser()('GET', '/api/staff/team')).status).toBe(401);
    const till = browser();
    await signIn(till, 'cashier@mawqid.demo', PASSWORD);
    expect((await till('GET', '/api/staff/team')).body.error.code).toBe('role_required');
    expect(
      (await till('POST', '/api/staff/team', { action: 'member.reset_password', id: huda.id })).status,
    ).toBe(403);
    const dev = browser();
    await signIn(dev, 'dev@mawqid.demo', PASSWORD);
    expect((await dev('GET', '/api/staff/team')).body.error.code).toBe('no_membership');
    expect(BRANCH).toBe(1);
  });
});
