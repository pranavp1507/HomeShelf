/**
 * Loans routes
 * Handles book borrowing, returning, and loan history
 */

import express, { Response } from 'express';
import { query, pool } from '../db';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { validateLoan, validatePagination } from '../middleware/validation';
import { AuthRequest } from '../types/express';
import config from '../config';
import { Loan, LoanWithDetails, LoanQueryParams } from '../types/loan';

const router = express.Router();

interface CountResult {
  count: string;
}

function parseFutureDate(value: unknown): Date {
  const d = new Date(String(value));
  if (isNaN(d.getTime()) || d <= new Date()) throw new AppError('due_date must be a valid future date', 400);
  return d;
}

// Borrow a book
router.post('/borrow',
  validateLoan,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { book_id, member_id } = req.body;
    const due = req.body.due_date !== undefined
      ? parseFutureDate(req.body.due_date)
      : new Date(Date.now() + config.loanPeriodDays * 86400000);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Atomically claim the book; the partial unique index backstops this
      const claimed = await client.query<{ id: number }>(
        'UPDATE books SET available = FALSE WHERE id = $1 AND available RETURNING id',
        [book_id]
      );
      if (claimed.rows.length === 0) {
        const exists = await client.query('SELECT 1 FROM books WHERE id = $1', [book_id]);
        throw exists.rows.length
          ? new AppError('Book is currently not available', 409)
          : new AppError('Book not found', 404);
      }

      const loanResult = await client.query<Loan>(
        'INSERT INTO loans (book_id, member_id, due_date) VALUES ($1, $2, $3) RETURNING *',
        [book_id, member_id, due]
      );

      await client.query('COMMIT');
      res.status(201).json(loanResult.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Return a book
router.post('/return',
  validateLoan,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { book_id } = req.body;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Find the active loan for the book
      const loanResult = await client.query<Loan>(
        'SELECT * FROM loans WHERE book_id = $1 AND return_date IS NULL ORDER BY borrow_date DESC LIMIT 1',
        [book_id]
      );

      if (loanResult.rows.length === 0) {
        throw new AppError('No active loan found for this book', 404);
      }

      const loan_id = loanResult.rows[0].id;

      // Update the loan with return date
      await client.query('UPDATE loans SET return_date = CURRENT_TIMESTAMP WHERE id = $1', [loan_id]);

      // Update book availability
      await client.query('UPDATE books SET available = TRUE WHERE id = $1', [book_id]);

      await client.query('COMMIT');
      res.status(200).json({ message: 'Book returned successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Renew an active loan (admin-only via adminForWrites). GREATEST ignores NULL due_date in Postgres.
router.post('/:id/renew', asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const explicit = req.body?.due_date !== undefined;
  const { rows } = explicit
    ? await query<Loan>(
        'UPDATE loans SET due_date = $1, reminded_at = NULL WHERE id = $2 AND return_date IS NULL RETURNING *',
        [parseFutureDate(req.body.due_date), id])
    : await query<Loan>(
        `UPDATE loans SET due_date = GREATEST(CURRENT_TIMESTAMP, due_date) + make_interval(days => $1), reminded_at = NULL
         WHERE id = $2 AND return_date IS NULL RETURNING *`,
        [config.loanPeriodDays, id]);
  if (rows.length === 0) throw new AppError('Active loan not found', 404);
  res.json(rows[0]);
}));

// Get loan history with pagination, filtering, and search
router.get('/', validatePagination, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { page, limit, status, search } = req.query as LoanQueryParams;

  // Pagination parameters
  const pageNum = parseInt(page || '1', 10);
  const limitNum = parseInt(limit || '25', 10);
  const offset = (pageNum - 1) * limitNum;

  let queryText = `
    SELECT
      loans.id,
      loans.book_id,
      loans.member_id,
      members.email AS member_email,
      loans.borrow_date,
      loans.due_date,
      loans.return_date,
      books.title AS book_title,
      members.name AS member_name
    FROM loans
    JOIN books ON loans.book_id = books.id
    JOIN members ON loans.member_id = members.id
  `;
  const params: any[] = [];
  const conditions: string[] = [];
  let paramIndex = 1;

  if (req.user!.role !== 'admin') {
    const { rows: own } = await query<{ id: number }>('SELECT id FROM members WHERE user_id = $1', [req.user!.userId]);
    if (own.length === 0) {
      res.json({ data: [], pagination: { page: pageNum, limit: limitNum, total: 0, totalPages: 0 } });
      return;
    }
    conditions.push(`loans.member_id = $${paramIndex}`);
    params.push(own[0].id);
    paramIndex++;
  }

  // Optional filters; ANDed after member scoping so a member can never widen their view
  for (const [key, col] of [['book_id', 'loans.book_id'], ['member_id', 'loans.member_id']] as const) {
    const raw = req.query[key];
    if (raw === undefined) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(`${key} must be a positive integer`, 400);
    conditions.push(`${col} = $${paramIndex}`);
    params.push(n);
    paramIndex++;
  }

  // Status filter (active, returned, overdue)
  if (status === 'active') {
    conditions.push('loans.return_date IS NULL');
  } else if (status === 'returned') {
    conditions.push('loans.return_date IS NOT NULL');
  } else if (status === 'overdue') {
    conditions.push('loans.return_date IS NULL AND loans.due_date < CURRENT_TIMESTAMP');
  }

  // Search filter (book title or member name)
  if (search) {
    conditions.push(`(LOWER(books.title) LIKE $${paramIndex} OR LOWER(members.name) LIKE $${paramIndex})`);
    params.push(`%${String(search).toLowerCase()}%`);
    paramIndex++;
  }

  if (conditions.length > 0) {
    queryText += ` WHERE ${conditions.join(' AND ')}`;
  }

  // Get total count before pagination
  const countQuery = `SELECT COUNT(*) FROM loans
    JOIN books ON loans.book_id = books.id
    JOIN members ON loans.member_id = members.id
    ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}`;
  const { rows: countRows } = await query<CountResult>(countQuery, params.slice(0, paramIndex - 1));
  const totalCount = parseInt(countRows[0].count, 10);

  queryText += ' ORDER BY loans.borrow_date DESC';

  // Add pagination
  queryText += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  params.push(limitNum, offset);

  const { rows } = await query<LoanWithDetails>(queryText, params);

  res.json({
    data: rows,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: totalCount,
      totalPages: Math.ceil(totalCount / limitNum)
    }
  });
}));

export default router;
