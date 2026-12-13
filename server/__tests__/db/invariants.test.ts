import request from 'supertest';
import { pool } from '../../src/db';
import { createApp } from '../../src/app';
import { generateToken } from '../../src/utils/authUtils';

// Runs only against a real, migrated Postgres (see `pnpm test:db`).
const d = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const admin = `Bearer ${generateToken({ userId: 1, username: 'admin', role: 'admin' })}`;

d('database invariants', () => {
  const app = createApp();
  beforeEach(() => pool.query('TRUNCATE loans, book_categories, books, members, categories, users RESTART IDENTITY CASCADE'));
  afterAll(() => pool.end());

  it('rejects a second active loan for the same book', async () => {
    await pool.query("INSERT INTO books (title, author) VALUES ('T', 'A')");
    await pool.query("INSERT INTO members (name, email) VALUES ('M1', 'm1@x.io'), ('M2', 'm2@x.io')");
    await pool.query('INSERT INTO loans (book_id, member_id) VALUES (1, 1)');
    await expect(pool.query('INSERT INTO loans (book_id, member_id) VALUES (1, 2)')).rejects.toMatchObject({ code: '23505' });
  });

  it('concurrent borrows: exactly one wins', async () => {
    await pool.query("INSERT INTO books (title, author) VALUES ('T', 'A')");
    await pool.query("INSERT INTO members (name, email) VALUES ('M1', 'm1@x.io'), ('M2', 'm2@x.io')");
    const [a, b] = await Promise.all([1, 2].map(member_id =>
      request(app).post('/api/loans/borrow').set('Authorization', admin).send({ book_id: 1, member_id })));
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it('bulk import persists good rows when one row fails', async () => {
    const long = 'x'.repeat(300); // exceeds varchar(255)
    const csv = `title,author\nGood1,A\n${long},A\nGood2,A\n`;
    const res = await request(app).post('/api/books/bulk-import').set('Authorization', admin)
      .attach('file', Buffer.from(csv), 'b.csv');
    expect(res.status).toBe(207);
    expect(res.body.importedBooks).toHaveLength(2);
    expect((await pool.query('SELECT count(*)::int AS n FROM books')).rows[0].n).toBe(2);
  });

  it('deleting a member with an active loan is refused and keeps data', async () => {
    await pool.query("INSERT INTO books (title, author, available) VALUES ('T', 'A', false)");
    await pool.query("INSERT INTO members (name, email) VALUES ('M1', 'm1@x.io')");
    await pool.query('INSERT INTO loans (book_id, member_id) VALUES (1, 1)');
    expect((await request(app).delete('/api/members/1').set('Authorization', admin)).status).toBe(409);
    expect((await pool.query('SELECT count(*)::int AS n FROM loans')).rows[0].n).toBe(1);
  });
});
