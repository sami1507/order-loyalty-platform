import pg from 'pg';
import { config } from './config';

// Identity keys, counts and money in minor units stay far below 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
// bigint[] (oid 1016) would otherwise arrive as an array of strings; parse it like int[] (oid 1007).
const oid = (n: number) => n as unknown as Parameters<typeof pg.types.getTypeParser>[0];
pg.types.setTypeParser(oid(1016), pg.types.getTypeParser(oid(1007)));

// One pool per process, surviving Next.js hot reloads in development.
const globalForDb = globalThis as unknown as { __olpPool?: pg.Pool };
export const pool: pg.Pool =
  globalForDb.__olpPool ??
  (globalForDb.__olpPool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 12,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
  }));

export type Db = pg.Pool | pg.PoolClient;
type Row = pg.QueryResultRow;

export async function query<T extends Row = Row>(text: string, params: unknown[] = [], db: Db = pool) {
  return (await db.query<T>(text, params)).rows;
}

export async function one<T extends Row = Row>(text: string, params: unknown[] = [], db: Db = pool) {
  return (await db.query<T>(text, params)).rows[0] as T | undefined;
}

/** A trusted server transaction (schema owner): commits on success, rolls back on any error. */
export async function tx<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Who is asking. Becomes transaction-local settings that the RLS policies read. */
export interface Claims {
  role: 'client' | 'staff';
  customerId?: number | null;
  guestId?: string | null;
  /** Set by the server after it has matched a tracking token to an order. */
  orderId?: number | null;
  branchIds?: number[];
}

/**
 * Run read-only queries as a restricted database role, so row-level security
 * decides what this caller can see. A mistake in a query cannot leak another
 * customer's order: for this caller the row does not exist.
 */
export async function readAs<T>(claims: Claims, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin read only');
    await client.query(`set local role ${claims.role === 'staff' ? 'app_staff' : 'app_client'}`);
    await client.query(
      `select set_config('app.customer_id', $1, true), set_config('app.guest_id', $2, true),
              set_config('app.order_id', $3, true), set_config('app.branch_ids', $4, true)`,
      [
        claims.customerId ? String(claims.customerId) : '',
        claims.guestId ?? '',
        claims.orderId ? String(claims.orderId) : '',
        (claims.branchIds ?? []).join(','),
      ],
    );
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Tell every listening screen that something about an order changed (delivered on commit). */
export async function notifyOrder(db: Db, branchId: number, orderId: number, kind: string) {
  await db.query(`select pg_notify('order_events', $1)`, [
    JSON.stringify({ b: branchId, o: orderId, k: kind }),
  ]);
}
