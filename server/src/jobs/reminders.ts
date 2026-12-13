import { query } from '../db';
import { sendMail, mailEnabled } from '../utils/mailer';
import config from '../config';

interface DueLoan { id: number; due_date: Date; title: string; name: string; email: string }

// Repeat policy: a loan is mailed when it is within 2 days of due (or overdue), then again
// at most every 3 days until returned. reminded_at is stamped only after a successful send.
export async function sendLoanReminders(now: Date = new Date()): Promise<number> {
  if (!mailEnabled()) return 0;
  const { rows } = await query<DueLoan>(
    `SELECT l.id, l.due_date, b.title, m.name, m.email
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN members m ON m.id = l.member_id
      WHERE l.return_date IS NULL
        AND l.due_date < $1::timestamptz + interval '2 days'
        AND (l.reminded_at IS NULL OR l.reminded_at < $1::timestamptz - interval '3 days')
        AND m.email IS NOT NULL
        AND m.email NOT ILIKE '%@library.app'`,
    [now]
  );
  let sent = 0;
  for (const loan of rows) {
    const due = new Date(loan.due_date);
    const overdue = due < now;
    const ok = await sendMail(
      loan.email,
      `${overdue ? 'Overdue' : 'Due soon'}: ${loan.title}`,
      `Hi ${loan.name},\n\n"${loan.title}" ${overdue ? 'was' : 'is'} due on ${due.toDateString()}. ` +
      `Please return it${overdue ? ' as soon as you can' : ''}.\n\n— ${config.libraryName}`
    );
    if (ok) {
      await query('UPDATE loans SET reminded_at = $1 WHERE id = $2', [now, loan.id]);
      sent++;
    }
  }
  return sent;
}
