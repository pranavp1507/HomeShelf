const mockQuery = jest.fn();
jest.mock('../../src/db', () => ({ query: (t: string, p?: any[]) => mockQuery(t, p) }));
const mockSend = jest.fn();
const mockEnabled = jest.fn();
jest.mock('../../src/utils/mailer', () => ({
  sendMail: (...a: any[]) => mockSend(...a),
  mailEnabled: () => mockEnabled(),
}));
import { sendLoanReminders } from '../../src/jobs/reminders';

const now = new Date('2026-12-13T09:00:00Z');
beforeEach(() => { jest.resetAllMocks(); mockEnabled.mockReturnValue(true); });

it('sends due-soon and overdue mails and stamps reminded_at only on success', async () => {
  mockQuery.mockImplementation(async (t: string) => t.startsWith('SELECT') ? { rows: [
    { id: 1, due_date: new Date('2026-12-14T00:00:00Z'), title: 'Dune', name: 'Ann', email: 'ann@x.io' },
    { id: 2, due_date: new Date('2026-12-01T00:00:00Z'), title: 'Emma', name: 'Bo', email: 'bo@x.io' },
  ] } : { rows: [], rowCount: 1 });
  mockSend.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

  expect(await sendLoanReminders(now)).toBe(1);
  expect(mockSend.mock.calls[0][1]).toMatch(/^Due soon: Dune/);
  expect(mockSend.mock.calls[1][1]).toMatch(/^Overdue: Emma/);
  const stamps = mockQuery.mock.calls.filter(([t]) => t.startsWith('UPDATE loans SET reminded_at'));
  expect(stamps).toEqual([[expect.any(String), [now, 1]]]);
});

it('selection SQL excludes returned loans, recent reminders, null and placeholder emails', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  await sendLoanReminders(now);
  const sql = mockQuery.mock.calls[0][0];
  expect(sql).toMatch(/return_date IS NULL/);
  expect(sql).toMatch(/interval '2 days'/);
  expect(sql).toMatch(/reminded_at IS NULL OR l\.reminded_at < \$1::timestamptz - interval '3 days'/);
  expect(sql).toMatch(/email IS NOT NULL/);
  expect(sql).toMatch(/NOT ILIKE '%@library\.app'/);
});

it('does nothing (no query, no stamp) when mail is disabled', async () => {
  mockEnabled.mockReturnValue(false);
  expect(await sendLoanReminders(now)).toBe(0);
  expect(mockQuery).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});
