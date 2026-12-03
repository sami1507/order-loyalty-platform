/**
 * Runs a command in one of the two isolated environments:
 *
 *   node scripts/run.mjs live    next dev -p 3000
 *   node scripts/run.mjs sandbox next dev -p 3001
 *
 * "sandbox" swaps in its own database (SANDBOX_DATABASE_URL), so a test order
 * can never reach the live database: the two processes share code, not data.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';

const [env, ...command] = process.argv.slice(2);
if (!['live', 'sandbox'].includes(env) || command.length === 0) {
  console.error('usage: node scripts/run.mjs <live|sandbox> <command...>');
  process.exit(2);
}
if (existsSync('.env')) process.loadEnvFile('.env'); // already-set variables win

const vars = { ...process.env, APP_ENV: env };
if (env === 'sandbox') {
  if (!vars.SANDBOX_DATABASE_URL) {
    console.error('SANDBOX_DATABASE_URL is not set — the sandbox needs its own database.');
    process.exit(2);
  }
  if (vars.SANDBOX_DATABASE_URL === vars.DATABASE_URL) {
    console.error('SANDBOX_DATABASE_URL must not point at the live database.');
    process.exit(2);
  }
  vars.DATABASE_URL = vars.SANDBOX_DATABASE_URL;
  // `next dev` keeps a lock in its output folder; give the sandbox its own.
  if (command.includes('dev')) vars.NEXT_DIST_DIR = '.next-sandbox';
}
vars.PATH = `${resolve('node_modules/.bin')}${delimiter}${vars.PATH}`;

const child = spawn(command[0], command.slice(1), {
  stdio: 'inherit',
  env: vars,
  shell: process.platform === 'win32',
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
