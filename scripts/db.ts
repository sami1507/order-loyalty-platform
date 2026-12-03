/**
 * Database tasks for the environment chosen by scripts/run.mjs:
 *   migrate — apply pending migrations
 *   seed    — load the demo shop into an empty database
 *   reset   — drop everything, migrate, seed (refused when NODE_ENV=production)
 */
import { config } from '../src/server/config';
import { pool } from '../src/server/db';
import { dropAll, migrate } from '../src/server/migrate';
import { isSeeded, seed } from '../src/server/seed';

const task = process.argv[2];
const tag = `[db:${task} · ${config.appEnv}]`;
const log = (line: string) => console.log(`${tag} ${line}`);

try {
  if (task === 'migrate') {
    const applied = await migrate(log);
    log(applied.length ? `${applied.length} migration(s) applied` : 'schema is up to date');
  } else if (task === 'seed') {
    if (await isSeeded()) log('database already has a shop — run the reset task to start over');
    else log(`demo data loaded: ${JSON.stringify(await seed({ password: config.seedPassword }))}`);
  } else if (task === 'reset') {
    if (config.isProduction) throw new Error('refusing to wipe a database when NODE_ENV=production');
    await dropAll();
    await migrate(log);
    log(`demo data loaded: ${JSON.stringify(await seed({ password: config.seedPassword }))}`);
  } else {
    throw new Error('usage: tsx scripts/db.ts <migrate|seed|reset>');
  }
} catch (error) {
  console.error(`${tag} failed: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
