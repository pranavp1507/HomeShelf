import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiFetch } from '../api';

describe('apiFetch', () => {
  beforeEach(() => {
    localStorage.setItem('token', 't');
    Object.defineProperty(window, 'location', { value: { href: '/' }, writable: true });
  });

  it('keeps the session on 403', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    const res = await apiFetch('/x');
    expect(res.status).toBe(403);
    expect(localStorage.getItem('token')).toBe('t');
  });

  it('sends the stored token when the caller sets no Authorization', async () => {
    const f = vi.fn<(u: string, o?: RequestInit) => Promise<Response>>(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', f);
    await apiFetch('/x');
    expect((f.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe('Bearer t');
    await apiFetch('/x', { headers: { Authorization: 'Bearer other' } });
    expect((f.mock.calls[1][1]!.headers as Record<string, string>).Authorization).toBe('Bearer other');
  });

  it('does not redirect on 401 when no token was sent (avoids reload loop on /login)', async () => {
    localStorage.removeItem('token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    const res = await apiFetch('/x');
    expect(res.status).toBe(401);
    expect(window.location.href).toBe('/');
  });

  it('logs out on 401', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    await expect(apiFetch('/x')).rejects.toThrow(/Session expired/);
    expect(localStorage.getItem('token')).toBeNull();
    expect(window.location.href).toBe('/login');
  });
});
