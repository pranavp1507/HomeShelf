import { schedule, validate } from 'node-cron';
import { query, pool } from './db';
import config, { assertSecureConfig } from './config';
import { createApp } from './app';
import { sendLoanReminders } from './jobs/reminders';

const configError = assertSecureConfig(config);
if (configError) {
  console.error(`FATAL: ${configError}`);
  process.exit(1);
}

const app = createApp();
app.listen(config.port, async () => {
  console.log(`HomeShelf API on :${config.port} (${config.nodeEnv})`);
  try {
    const { rows } = await query<{ count: string }>("SELECT COUNT(*) FROM users WHERE role = 'admin'");
    console.log(Number(rows[0].count) ? `Found ${rows[0].count} admin user(s).` : 'No admin user found. Initial setup via frontend is required.');
  } catch (err: any) {
    console.error('Admin check failed:', err.message);
  }

  if (config.overdueChecksEnabled) {
    if (!validate(config.reminderCron)) {
      console.error(`[reminders] invalid REMINDER_CRON "${config.reminderCron}"; loan reminders NOT scheduled`);
    } else {
      schedule(config.reminderCron, () => {
        sendLoanReminders()
          .then(n => console.log(`[reminders] sent ${n}`))
          .catch(err => console.error('[reminders] failed:', err.message));
      });
      console.log(`Loan reminders scheduled (${config.reminderCron})`);
    }
  }
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => pool.end(() => process.exit(0)));
}
