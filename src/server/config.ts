import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Next.js loads .env by itself; scripts and tests go through here first.
const envFile = resolve(process.cwd(), '.env');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

export type AppEnv = 'live' | 'sandbox';

const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
const appEnv: AppEnv = process.env.APP_ENV === 'sandbox' ? 'sandbox' : 'live';

function databaseUrl(): string {
  // The test suite wipes its database, so it must never be handed the live one.
  const url = isTest ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      `${isTest ? 'TEST_DATABASE_URL' : 'DATABASE_URL'} is not set. Copy .env.example to .env and adjust it.`,
    );
  }
  return url;
}

export const config = {
  appEnv,
  isSandbox: appEnv === 'sandbox',
  isTest,
  isProduction: process.env.NODE_ENV === 'production',
  get databaseUrl() {
    return databaseUrl();
  },
  demoMode: process.env.DEMO_MODE === 'true',
  seedPassword: process.env.SEED_PASSWORD || 'change-me-demo-pass',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS) || 12,
  liveUrl: process.env.LIVE_URL || 'http://localhost:3000',
  sandboxUrl: process.env.SANDBOX_URL || 'http://localhost:3001',
  /** Sandbox orders are numbered TEST-1042 so nobody mistakes them for real ones. */
  orderPrefix: appEnv === 'sandbox' ? 'TEST-' : '',
} as const;
