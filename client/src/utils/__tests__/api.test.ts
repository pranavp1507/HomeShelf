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

  it('logs out on 401', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    await expect(apiFetch('/x')).rejects.toThrow(/Session expired/);
    expect(localStorage.getItem('token')).toBeNull();
    expect(window.location.href).toBe('/login');
  });
});
