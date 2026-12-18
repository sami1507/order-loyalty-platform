import { setTimeout as sleep } from 'node:timers/promises';
import push from 'web-push';
import { config } from '../src/server/config';
import { pool } from '../src/server/db';
import { deliverReady, pushSettings } from '../src/server/push';

async function main() {
  const vapidDetails = pushSettings();
  if (!vapidDetails || config.isTest || config.demoMode || config.isSandbox)
    throw new Error('Worker disabled');
  let stop = false;
  process.once('SIGTERM', () => {
    stop = true;
  });
  process.once('SIGINT', () => {
    stop = true;
  });
  while (!stop) {
    const sent = await deliverReady((sub, payload) =>
      push.sendNotification(sub, payload, { vapidDetails, TTL: 120, timeout: 8000, urgency: 'high' }),
    );
    if (!sent) await sleep(5000);
  }
}
main()
  .catch(() => {
    console.error('Ready notification worker stopped. Check configuration and database.');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
