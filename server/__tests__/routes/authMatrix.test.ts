import request from 'supertest';
import { generateToken } from '../../src/utils/authUtils';

const mockQuery = jest.fn(async (text: string, _params?: any[]) => {
  if (/COUNT\(\*\)/i.test(text)) return { rows: [{ count: '0' }], rowCount: 1 };
  return { rows: [{ id: 1, title: 'T', author: 'A' }], rowCount: 1 };
});
jest.mock('../../src/db', () => ({
  query: (t: string, p?: any[]) => mockQuery(t, p),
  pool: {
    connect: async () => ({ query: (t: string, p?: any[]) => mockQuery(t, p), release: () => {} }),
    end: async () => {},
  },
}));

import { createApp } from '../../src/app';

const app = createApp();
const admin = `Bearer ${generateToken({ userId: 1, username: 'admin', role: 'admin' })}`;
const member = `Bearer ${generateToken({ userId: 2, username: 'bob', role: 'member' })}`;

describe('auth matrix', () => {
  it.each(['/api/books', '/api/members', '/api/loans', '/api/dashboard', '/api/categories'])(
    'anon GET %s -> 401', async (url) => {
      expect((await request(app).get(url)).status).toBe(401);
    });

  it('invalid token -> 401 (not 403)', async () => {
    expect((await request(app).get('/api/books').set('Authorization', 'Bearer nope')).status).toBe(401);
  });

  it('setup-status stays public', async () => {
    expect((await request(app).get('/api/auth/setup-status')).status).toBe(200);
  });

  it('member can read books', async () => {
    expect((await request(app).get('/api/books').set('Authorization', member)).status).toBe(200);
  });

  it.each([
    ['post', '/api/books'],
    ['put', '/api/books/1'],
    ['delete', '/api/books/1'],
    ['post', '/api/members'],
    ['delete', '/api/members/1'],
    ['post', '/api/loans/borrow'],
    ['post', '/api/loans/return'],
    ['post', '/api/books/bulk-import'],
    ['post', '/api/books/lookup'],
  ])('member %s %s -> 403', async (method, url) => {
    const res = await (request(app) as any)[method](url).set('Authorization', member).send({});
    expect(res.status).toBe(403);
  });

  it('admin can create a book', async () => {
    const res = await request(app).post('/api/books').set('Authorization', admin)
      .send({ title: 'T', author: 'A' });
    expect(res.status).toBe(201);
  });
});
