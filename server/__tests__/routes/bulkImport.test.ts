import request from 'supertest';
import nock from 'nock';
import { generateToken } from '../../src/utils/authUtils';

const mockQuery = jest.fn();
jest.mock('../../src/db', () => ({
  query: (t: string, p?: any[]) => mockQuery(t, p),
  pool: { connect: async () => ({ query: (t: string, p?: any[]) => mockQuery(t, p), release: () => {} }), end: async () => {} },
}));
import { createApp } from '../../src/app';

const admin = `Bearer ${generateToken({ userId: 1, username: 'admin', role: 'admin' })}`;

it('a failing row rolls back only itself; later rows still import', async () => {
  const calls: string[] = [];
  let bookId = 0;
  mockQuery.mockImplementation(async (text: string, params?: any[]) => {
    calls.push(text);
    if (text.startsWith('INSERT INTO books')) {
      if (params![0] === 'Bad') throw Object.assign(new Error('value too long'), { code: '22001' });
      return { rows: [{ id: ++bookId }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const csv = 'title,author\nGood1,A\nBad,A\nGood2,A\n';
  const res = await request(createApp()).post('/api/books/bulk-import').set('Authorization', admin)
    .attach('file', Buffer.from(csv), 'b.csv');
  expect(res.status).toBe(207);
  expect(res.body.importedBooks).toHaveLength(2);
  expect(res.body.errors[0]).toMatch(/^Row 3:/);
  expect(calls).toContain('ROLLBACK TO SAVEPOINT row');
  expect(calls[calls.length - 1]).toBe('COMMIT');
});

it('member import: a failing row does not poison later rows', async () => {
  mockQuery.mockImplementation(async (text: string, params?: any[]) => {
    if (text.startsWith('INSERT INTO members') && params![1] === 'b@x.io') throw Object.assign(new Error('dup'), { code: '23505' });
    if (text.startsWith('INSERT INTO members')) return { rows: [{ id: 1, name: params![0] }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const csv = 'name,email\nA,a@x.io\nB,b@x.io\nC,c@x.io\n';
  const res = await request(createApp()).post('/api/members/bulk-import').set('Authorization', admin)
    .attach('file', Buffer.from(csv), 'm.csv');
  expect(res.body.imported).toBe(2);
  expect(res.body.errors).toHaveLength(1);
});

it('invalid ISBN row is rejected before any cover download', async () => {
  const scope = nock('https://img.test').get('/c.png').reply(200, Buffer.from('png'));
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
  const csv = 'title,author,isbn,cover_image_url\nT,A,123,https://img.test/c.png\n';
  const res = await request(createApp()).post('/api/books/bulk-import').set('Authorization', admin)
    .attach('file', Buffer.from(csv), 'i.csv');
  expect(res.body.errors.join('\n')).toContain('Row 2: Invalid ISBN');
  expect(scope.isDone()).toBe(false);
  nock.cleanAll();
});

it('bulk import accepts metadata columns and rejects a bad year per row', async () => {
  const inserts: any[][] = [];
  mockQuery.mockImplementation(async (text: string, params?: any[]) => {
    if (text.startsWith('INSERT INTO books')) { inserts.push(params!); return { rows: [{ id: inserts.length }], rowCount: 1 }; }
    return { rows: [], rowCount: 0 };
  });
  const csv = 'title,author,publisher,published_year,shelf_location,notes\nA,X,Pub,1999,H2,n1\nB,X,Pub,abc,,\n';
  const res = await request(createApp()).post('/api/books/bulk-import').set('Authorization', admin)
    .attach('file', Buffer.from(csv), 'm.csv');
  expect(res.body.importedBooks).toHaveLength(1);
  expect(inserts[0].slice(5)).toEqual(['Pub', 1999, 'H2', 'n1']);
  expect(res.body.errors[0]).toMatch(/^Row 3: published_year/);
});
