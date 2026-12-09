import { randomInt } from 'node:crypto';
import type { StaffRole } from '@/shared/types';
import { one, query, tx, type Db } from './db';
import { AppError, badRequest, conflict, forbidden, notFound } from './errors';
import { audit } from './manage';
import type { StaffCtx } from './orders';
import { hashPassword, verifyPassword } from './security';

// Staff accounts, managed by the people who run the shop.
//
//   - The owner manages everyone. A manager manages cashiers and prep staff only,
//     and can never hand out the manager or owner role.
//   - Nobody changes their own role or switches themselves off, and the shop
//     always keeps at least one active owner — so nobody can be locked out.
//   - Passwords are never chosen for someone else: creating an account or
//     resetting a password produces a temporary one, shown once, which must be
//     replaced at the first sign-in. It is never stored or logged in readable form.
//   - Accounts are switched off, not deleted: past orders and the change log refer to them.

const MANAGEABLE: Record<StaffRole, StaffRole[]> = {
  owner: ['owner', 'manager', 'cashier', 'prep'],
  manager: ['cashier', 'prep'],
  cashier: [],
  prep: [],
};
const mayManage = (staff: StaffCtx, role: StaffRole) => MANAGEABLE[staff.role].includes(role);
function requireTeamAccess(staff: StaffCtx) {
  if (MANAGEABLE[staff.role].length === 0) {
    throw forbidden('role_required', 'Only a manager or the owner can manage staff accounts.');
  }
}

export const MIN_PASSWORD = 10;

// No 0/O, 1/I/L: the password is read from one screen and typed on another.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Twelve random characters (about 59 bits), grouped for reading aloud: "K7QM-2XPA-9RTD". */
function temporaryPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]!);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((g) => g.join('')).join('-');
}

interface MemberRow {
  id: number;
  email: string;
  full_name: string;
  is_active: boolean;
  must_change_password: boolean;
  version: number;
  role: StaffRole;
  station_code: string | null;
}
const MEMBER_SQL = `
  select u.id, u.email, u.full_name, u.is_active, u.must_change_password, u.version, m.role, m.station_code
    from staff_memberships m join users u on u.id = m.user_id`;
const memberView = (m: MemberRow) => ({
  id: m.id,
  email: m.email,
  fullName: m.full_name,
  role: m.role,
  stationCode: m.station_code,
  isActive: m.is_active,
  mustChangePassword: m.must_change_password,
  version: m.version,
});
/** What goes into the change log: who and which role — never anything about passwords. */
const logged = (m: MemberRow) => ({
  email: m.email,
  fullName: m.full_name,
  role: m.role,
  stationCode: m.station_code,
  isActive: m.is_active,
});

/** Prep staff belong to one of the branch's stations; everyone else to none. */
async function stationFor(db: Db, branchId: number, role: StaffRole, stationCode: string | null) {
  if (role !== 'prep') return null;
  if (!stationCode) throw badRequest('station_required', 'Prep staff need a station.');
  const known = await one(
    'select 1 from stations where branch_id = $1 and code = $2',
    [branchId, stationCode],
    db,
  );
  if (!known) throw badRequest('station_unknown', 'That station does not exist in this branch.');
  return stationCode;
}

/**
 * The actor's role as it is now, read inside the transaction. A request that
 * started when someone was still an owner must not finish with that authority
 * if they were demoted or switched off in the meantime.
 */
async function actorNow(db: Db, staff: StaffCtx): Promise<StaffCtx> {
  const row = await one<{ role: StaffRole }>(
    `select m.role from staff_memberships m join users u on u.id = m.user_id
      where m.branch_id = $1 and u.id = $2 and u.is_active`,
    [staff.branchId, staff.userId],
    db,
  );
  if (!row || MANAGEABLE[row.role].length === 0) {
    throw forbidden('role_required', 'Only a manager or the owner can manage staff accounts.');
  }
  return { ...staff, role: row.role };
}
const lockTeam = (db: Db, branchId: number) =>
  db.query('select id from branches where id = $1 for update', [branchId]);

const member = (db: Db, branchId: number, userId: number, lock: boolean) =>
  one<MemberRow>(
    `${MEMBER_SQL} where m.branch_id = $1 and u.id = $2 ${lock ? 'for update of u' : ''}`,
    [branchId, userId],
    db,
  );

export async function teamOverview(staff: StaffCtx) {
  requireTeamAccess(staff);
  const members = await query<MemberRow>(
    `${MEMBER_SQL} where m.branch_id = $1
      order by u.is_active desc,
               case m.role when 'owner' then 0 when 'manager' then 1 when 'cashier' then 2 else 3 end, u.full_name`,
    [staff.branchId],
  );
  const stations = await query<{ code: string; name_ar: string; name_en: string }>(
    'select code, name_ar, name_en from stations where branch_id = $1 order by id',
    [staff.branchId],
  );
  return {
    me: { id: staff.userId, role: staff.role },
    assignableRoles: MANAGEABLE[staff.role],
    stations: stations.map((s) => ({ code: s.code, nameAr: s.name_ar, nameEn: s.name_en })),
    members: members.map((m) => ({
      ...memberView(m),
      canManage: mayManage(staff, m.role),
      isMe: m.id === staff.userId,
    })),
  };
}
export type Team = Awaited<ReturnType<typeof teamOverview>>;
export type TeamMember = Team['members'][number];

export interface NewMember {
  email: string;
  fullName: string;
  role: StaffRole;
  stationCode: string | null;
}
export async function createMember(
  staff: StaffCtx,
  input: NewMember,
): Promise<{ id: number; temporaryPassword: string }> {
  requireTeamAccess(staff);
  if (!mayManage(staff, input.role)) throw forbidden('role_not_allowed', 'You cannot give this role.');
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  return tx(async (db) => {
    await lockTeam(db, staff.branchId);
    const actor = await actorNow(db, staff);
    if (!mayManage(actor, input.role)) throw forbidden('role_not_allowed', 'You cannot give this role.');
    const station = await stationFor(db, staff.branchId, input.role, input.stationCode);
    // E-mail addresses are unique across the whole installation, whatever the letter case.
    const taken = await one('select 1 from users where lower(email) = lower($1)', [input.email], db);
    if (taken) throw conflict('email_taken', 'This email address already has an account.');
    const user = await one<{ id: number }>(
      `insert into users (email, full_name, password_hash, must_change_password)
       values (lower($1), $2, $3, true) returning id`,
      [input.email, input.fullName, hash],
      db,
    );
    await db.query(
      'insert into staff_memberships (user_id, branch_id, role, station_code) values ($1, $2, $3, $4)',
      [user!.id, staff.branchId, input.role, station],
    );
    const created = await member(db, staff.branchId, user!.id, false);
    await audit(db, staff, 'staff.create', 'user', user!.id, null, null, logged(created!));
    return { id: user!.id, temporaryPassword: password };
  });
}

export interface MemberChange {
  id: number;
  /** The version the form was showing. */
  version: number;
  fullName: string;
  role: StaffRole;
  stationCode: string | null;
  isActive: boolean;
}
export async function updateMember(staff: StaffCtx, input: MemberChange): Promise<void> {
  requireTeamAccess(staff);
  await tx(async (db) => {
    // One team edit at a time per branch, so the owner count below cannot be raced.
    await lockTeam(db, staff.branchId);
    const actor = await actorNow(db, staff);
    const before = await member(db, staff.branchId, input.id, true);
    if (!before) throw notFound('Staff member');
    // Both the role the account has now and the role it would get must be within reach.
    if (!mayManage(actor, before.role) || !mayManage(actor, input.role)) {
      throw forbidden('role_not_allowed', 'You cannot change this account or give this role.');
    }
    if (before.version !== input.version) {
      throw conflict('stale_team', 'This account was changed on another screen.', {
        member: memberView(before),
      });
    }
    const losesOwner =
      before.role === 'owner' && before.is_active && (input.role !== 'owner' || !input.isActive);
    if (losesOwner) {
      const others = await one<{ n: number }>(
        `select count(*)::int as n from staff_memberships m join users u on u.id = m.user_id
          where m.branch_id = $1 and m.role = 'owner' and u.is_active and u.id <> $2`,
        [staff.branchId, before.id],
        db,
      );
      if (others!.n === 0) throw conflict('last_owner', 'The shop must keep at least one active owner.');
    }
    if (before.id === actor.userId && (input.role !== before.role || !input.isActive)) {
      throw badRequest('self_change', 'You cannot change your own role or switch your own account off.');
    }
    const station = await stationFor(db, staff.branchId, input.role, input.stationCode);
    await db.query('update users set full_name = $2, is_active = $3, version = version + 1 where id = $1', [
      input.id,
      input.fullName,
      input.isActive,
    ]);
    await db.query(
      'update staff_memberships set role = $3, station_code = $4 where user_id = $1 and branch_id = $2',
      [input.id, staff.branchId, input.role, station],
    );
    // Switched off means out now, on every device — not when the session happens to expire.
    if (!input.isActive) await db.query('delete from staff_sessions where user_id = $1', [input.id]);
    const after = await member(db, staff.branchId, input.id, false);
    await audit(db, staff, 'staff.update', 'user', input.id, null, logged(before), logged(after!));
  });
}

/** A new temporary password for someone who forgot theirs. Signs them out everywhere. */
export async function resetMemberPassword(
  staff: StaffCtx,
  userId: number,
): Promise<{ temporaryPassword: string }> {
  requireTeamAccess(staff);
  if (userId === staff.userId) {
    throw badRequest('self_reset', 'Change your own password from your account instead.');
  }
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  return tx(async (db) => {
    await lockTeam(db, staff.branchId);
    const actor = await actorNow(db, staff);
    const target = await member(db, staff.branchId, userId, true);
    if (!target) throw notFound('Staff member');
    if (!mayManage(actor, target.role))
      throw forbidden('role_not_allowed', 'You cannot reset this password.');
    await db.query(
      'update users set password_hash = $2, must_change_password = true, version = version + 1 where id = $1',
      [userId, hash],
    );
    await db.query('delete from staff_sessions where user_id = $1', [userId]);
    await audit(db, staff, 'staff.password_reset', 'user', userId, null, null, null);
    return { temporaryPassword: password };
  });
}

/**
 * Any signed-in staff member replaces their own password. The current one is
 * asked for again, and every other session of the account is closed.
 */
export async function changeOwnPassword(
  userId: number,
  current: string,
  next: string,
  keepTokenHash: string,
) {
  if (next.length < MIN_PASSWORD) {
    throw badRequest('password_short', `A password needs at least ${MIN_PASSWORD} characters.`);
  }
  const nextHash = await hashPassword(next);
  await tx(async (db) => {
    const user = await one<{ email: string; password_hash: string }>(
      'select email, password_hash from users where id = $1 and is_active for update',
      [userId],
      db,
    );
    if (!user || !(await verifyPassword(current, user.password_hash))) {
      throw new AppError(401, 'wrong_password', 'The current password is not correct.');
    }
    if (current === next)
      throw badRequest('password_same', 'Choose a password different from the current one.');
    if (next.toLowerCase() === user.email.toLowerCase()) {
      throw badRequest('password_is_email', 'The password cannot be your email address.');
    }
    await db.query('update users set password_hash = $2, must_change_password = false where id = $1', [
      userId,
      nextHash,
    ]);
    await db.query('delete from staff_sessions where user_id = $1 and token_hash <> $2', [
      userId,
      keepTokenHash,
    ]);
    await db.query(
      `insert into audit_log (branch_id, user_id, action, entity, entity_id)
       values ((select branch_id from staff_memberships where user_id = $1 limit 1), $1, 'staff.password_change', 'user', $1)`,
      [userId],
    );
  });
}
