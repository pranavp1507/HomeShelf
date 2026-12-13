import request from 'supertest';
import { generateToken } from '../../src/utils/authUtils';

const defaultImpl = async (text: string, _params?: any[]): Promise<any> => {
  if (/COUNT\(\*\)/i.test(text)) return { rows: [{ count: '0' }], rowCount: 1 };
  return { rows: [{ id: 1, title: 'T', author: 'A' }], rowCount: 1 };
};
const mockQuery = jest.fn(defaultImpl);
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

afterEach(() => { mockQuery.mockReset().mockImplementation(defaultImpl); });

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

describe('member scoping', () => {
  it('member cannot list members', async () => {
    expect((await request(app).get('/api/members').set('Authorization', member)).status).toBe(403);
  });

  it('member without linked member sees no loans', async () => {
    mockQuery.mockImplementation(async (text: string) =>
      /FROM members WHERE user_id/.test(text) ? { rows: [], rowCount: 0 } : { rows: [{ count: '5' }], rowCount: 1 });
    const res = await request(app).get('/api/loans').set('Authorization', member);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('member loans are filtered by linked member id', async () => {
    const seen: any[][] = [];
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (/FROM members WHERE user_id/.test(text)) return { rows: [{ id: 7 }], rowCount: 1 };
      seen.push([text, params]);
      return /COUNT\(\*\)/.test(text) ? { rows: [{ count: '0' }], rowCount: 1 } : { rows: [], rowCount: 0 };
    });
    await request(app).get('/api/loans').set('Authorization', member);
    const loansQuery = seen.find(([t]) => /FROM loans/.test(t) && /LIMIT/.test(t))!;
    expect(loansQuery[0]).toMatch(/loans\.member_id = \$/);
    expect(loansQuery[1]).toContain(7);
  });
});
