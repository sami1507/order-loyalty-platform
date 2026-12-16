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
import { createRequire } from 'node:module';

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
// Resolve the same local binaries on every platform. On Windows Path and PATH
// can collide and the .cmd shim then fails to locate Node.
const require = createRequire(import.meta.url);
const entry = command[0] === 'tsx' ? 'tsx/cli' : command[0] === 'next' ? 'next/dist/bin/next' : null;
if (!entry) throw new Error('Expected next or tsx');
const child = spawn(process.execPath, [require.resolve(entry), ...command.slice(1)], {
  stdio: 'inherit',
  env: vars,
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
