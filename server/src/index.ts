import { schedule } from 'node-cron';
import { query, pool } from './db';
import config, { assertSecureConfig } from './config';
import { createApp } from './app';

const configError = assertSecureConfig(config);
if (configError) {
  console.error(`FATAL: ${configError}`);
  process.exit(1);
}

interface OverdueLoanResult {
  loan_id: number;
  book_title: string;
  member_name: string;
  due_date: Date;
}

// Function to check for overdue loans
const checkOverdueLoans = async (): Promise<void> => {
  try {
    const { rows } = await query<OverdueLoanResult>(
      `SELECT
        l.id AS loan_id,
        b.title AS book_title,
        m.name AS member_name,
        l.due_date
      FROM loans l
      JOIN books b ON l.book_id = b.id
      JOIN members m ON l.member_id = m.id
      WHERE l.return_date IS NULL AND l.due_date < CURRENT_TIMESTAMP`
    );

    if (rows.length > 0) {
      console.warn(`[OVERDUE REMINDER] Found ${rows.length} overdue loans:`);
      rows.forEach(loan => {
        console.warn(
          `  - Loan ID: ${loan.loan_id}, Book: "${loan.book_title}", Member: ${loan.member_name}, Due Date: ${new Date(loan.due_date).toLocaleDateString()}`
        );
      });
      // Here you would typically implement a notification mechanism
      // (e.g., email, push notification, in-app alert)
    } else {
      console.log('[OVERDUE REMINDER] No overdue loans found.');
    }
  } catch (err: any) {
    console.error('[OVERDUE REMINDER ERROR]', err.stack);
  }
};

const app = createApp();
app.listen(config.port, async () => {
  console.log(`HomeShelf API on :${config.port} (${config.nodeEnv})`);
  try {
    const { rows } = await query<{ count: string }>("SELECT COUNT(*) FROM users WHERE role = 'admin'");
    console.log(Number(rows[0].count) ? `Found ${rows[0].count} admin user(s).` : 'No admin user found. Initial setup via frontend is required.');
  } catch (err: any) {
    console.error('Admin check failed:', err.message);
  }

  // Overdue cron: keep as-is until Task 16 replaces it
  if (config.overdueChecksEnabled) {
    const cronPattern = `*/${config.overdueCheckInterval} * * * *`;
    schedule(cronPattern, () => {
      console.log('[CRON JOB] Checking for overdue loans...');
      checkOverdueLoans();
    });
    console.log(`Overdue checks scheduled (every ${config.overdueCheckInterval} minutes)`);
  }
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => pool.end(() => process.exit(0)));
}
