import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LoanHistory from '../LoanHistory';

let isAdmin = true;
vi.mock('../AuthContext', () => ({ useAuth: () => ({ token: 't', isAdmin }) }));

const page = (data: unknown[]) =>
  new Response(JSON.stringify({ data, pagination: { total: data.length, totalPages: 1 } }), { status: 200 });
const loans = [
  { id: 1, book_title: 'A', member_name: 'M', borrow_date: '2026-12-01', due_date: '2026-12-20', return_date: null },
  { id: 2, book_title: 'B', member_name: 'M', borrow_date: '2026-11-01', due_date: '2026-11-15', return_date: '2026-11-10' },
];

describe('LoanHistory', () => {
  afterEach(() => { isAdmin = true; });

  it('requests loans filtered by bookId', async () => {
    const fetchMock = vi.fn<(u: string) => Promise<Response>>(async () => page([]));
    vi.stubGlobal('fetch', fetchMock);
    render(<MemoryRouter><LoanHistory bookId={3} compact /></MemoryRouter>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/[?&]book_id=3/);
  });

  it('shows Renew only for active loans when admin', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => page(loans)));
    render(<MemoryRouter><LoanHistory /></MemoryRouter>);
    expect(await screen.findAllByRole('button', { name: /renew/i })).toHaveLength(1);
  });

  it('hides Renew for non-admins', async () => {
    isAdmin = false;
    vi.stubGlobal('fetch', vi.fn(async () => page(loans)));
    render(<MemoryRouter><LoanHistory bookId={1} compact /></MemoryRouter>);
    await screen.findByText('A');
    expect(screen.queryByRole('button', { name: /renew/i })).toBeNull();
  });

  it('surfaces server error when renew fails', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('/renew')
        ? new Response(JSON.stringify({ error: 'Active loan not found' }), { status: 404 })
        : page(loans));
    vi.stubGlobal('fetch', fetchMock);
    render(<MemoryRouter><LoanHistory /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /renew/i }));
    expect(await screen.findByText('Active loan not found')).toBeTruthy();
  });
});
