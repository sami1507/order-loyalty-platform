import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pool } from './db';

const migrationsDir = resolve(process.cwd(), 'db/migrations');
const LOCK_KEY = 550_112_907;

/** Apply every db/migrations/*.sql file that has not run yet, in file-name order. */
export async function migrate(log: (line: string) => void = () => undefined): Promise<string[]> {
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(
      `create table if not exists schema_migrations (
         version text primary key, applied_at timestamptz not null default now())`,
    );
    const done = new Set(
      (await client.query<{ version: string }>('select version from schema_migrations')).rows.map(
        (r) => r.version,
      ),
    );
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(resolve(migrationsDir, file), 'utf8');
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query('insert into schema_migrations (version) values ($1)', [file]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
      applied.push(file);
      log(`applied ${file}`);
    }
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
  return applied;
}

/** Drop everything in the public schema. Never offered against a production database. */
export async function dropAll(): Promise<void> {
  await pool.query('drop schema public cascade; create schema public;');
}
