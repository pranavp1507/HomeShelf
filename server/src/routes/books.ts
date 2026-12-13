/**
 * Books routes
 * Handles book CRUD operations, ISBN lookup, bulk import, and cover uploads
 */

import express, { Response, NextFunction } from 'express';
import axios from 'axios';
import { parse } from 'csv-parse/sync';
import { query, pool } from '../db';
import * as authUtils from '../utils/authUtils';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { validateBook, normalizeBookMeta, validatePagination, normalizeIsbn, isValidISBN } from '../middleware/validation';
import { coverUpload, csvUpload, removeCover } from '../utils/fileUpload';
import { downloadCover } from '../utils/coverDownload';
import { AuthRequest } from '../types/express';
import { Book, BookWithCategories, BookQueryParams } from '../types/book';
import config from '../config';

const router = express.Router();

interface Category {
  id: number;
  name: string;
}

interface BookWithCategoriesDB extends Book {
  categories: Category[];
}

// Get all books with pagination, search, and filters
router.get('/', validatePagination, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { search, availableStatus, categoryIds, sortBy, sortOrder, page, limit } = req.query as BookQueryParams;

  // Pagination parameters
  const pageNum = parseInt(page || '1', 10);
  const limitNum = parseInt(limit || '25', 10);
  const offset = (pageNum - 1) * limitNum;

  let queryText = `
    SELECT
      b.*,
      COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL), '[]') AS categories
    FROM books b
    LEFT JOIN book_categories bc ON b.id = bc.book_id
    LEFT JOIN categories c ON bc.category_id = c.id
  `;
  const params: any[] = [];
  const conditions: string[] = [];
  let paramIndex = 1;

  if (search) {
    conditions.push(`(LOWER(b.title) LIKE $${paramIndex} OR LOWER(b.author) LIKE $${paramIndex} OR LOWER(b.isbn) LIKE $${paramIndex} OR LOWER(b.shelf_location) LIKE $${paramIndex})`);
    params.push(`%${String(search).toLowerCase()}%`);
    paramIndex++;
  }

  if (availableStatus !== undefined) {
    const isAvailable = availableStatus === 'true';
    conditions.push(`b.available = $${paramIndex}`);
    params.push(isAvailable);
    paramIndex++;
  }

  if (categoryIds) {
    const ids = String(categoryIds).split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id));
    if (ids.length > 0) {
      conditions.push(`b.id IN (
        SELECT DISTINCT bc_filter.book_id
        FROM book_categories bc_filter
        WHERE bc_filter.category_id = ANY($${paramIndex}::int[])
      )`);
      params.push(ids);
      paramIndex += 1;
    }
  }

  if (conditions.length > 0) {
    queryText += ` WHERE ${conditions.join(' AND ')}`;
  }

  queryText += ' GROUP BY b.id';

  // Get total count before pagination
  const countQuery = `SELECT COUNT(*) FROM (${queryText}) AS count_query`;
  const { rows: countRows } = await query<{ count: string }>(countQuery, params);
  const totalCount = parseInt(countRows[0].count, 10);

  const validSortColumns = ['title', 'author', 'isbn', 'available', 'id', 'created_at'];
  const finalSortBy = validSortColumns.includes(String(sortBy).toLowerCase()) ? String(sortBy).toLowerCase() : 'id';
  const finalSortOrder = String(sortOrder).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  queryText += ` ORDER BY b.${finalSortBy} ${finalSortOrder}`;

  // Add pagination
  queryText += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  params.push(limitNum, offset);

  const { rows } = await query<BookWithCategoriesDB>(queryText, params);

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

// ISBN lookup from Open Library and Google Books
router.post('/lookup', asyncHandler(async (req: AuthRequest, res: Response) => {
  const isbn = normalizeIsbn(String(req.body.isbn || ''));

  if (!isbn) {
    throw new AppError('ISBN is required', 400);
  }

  let bookData = {
    title: '',
    author: '',
    coverUrl: '',
    description: '',
    publisher: '',
    published_year: null as number | null,
  };

  // 1. Try Open Library
  try {
    const openLibraryUrl = `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`;
    const openLibraryResponse = await axios.get(openLibraryUrl);
    const olData = openLibraryResponse.data[`ISBN:${isbn}`];

    if (olData) {
      bookData.title = olData.title || '';
      bookData.author = olData.authors ? olData.authors.map((a: any) => a.name).join(', ') : '';
      if (olData.cover && olData.cover.large) {
        bookData.coverUrl = olData.cover.large;
      } else {
        bookData.coverUrl = `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg`;
      }
      bookData.publisher = olData.publishers?.[0]?.name || '';
      const y = /\d{4}/.exec(olData.publish_date || '');
      bookData.published_year = y ? Number(y[0]) : null;
    }
  } catch (olErr: any) {
    console.error('Open Library lookup failed:', olErr.message);
  }

  // 2. Fallback to Google Books if data is incomplete and key is provided
  const googleApiKey = config.googleBooksApiKey;
  if ((!bookData.title || !bookData.coverUrl || !bookData.publisher) && googleApiKey) {
    try {
      const googleBooksUrl = `https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&key=${googleApiKey}`;
      const googleBooksResponse = await axios.get(googleBooksUrl);
      const gbData = googleBooksResponse.data.items && googleBooksResponse.data.items[0];

      if (gbData) {
        if (!bookData.title) {
          bookData.title = gbData.volumeInfo.title || '';
        }
        if (!bookData.author && gbData.volumeInfo.authors) {
          bookData.author = gbData.volumeInfo.authors.join(', ');
        }
        if (!bookData.coverUrl && gbData.volumeInfo.imageLinks) {
          bookData.coverUrl = gbData.volumeInfo.imageLinks.thumbnail || gbData.volumeInfo.imageLinks.smallThumbnail || '';
        }
        if (!bookData.description && gbData.volumeInfo.description) {
          bookData.description = gbData.volumeInfo.description;
        }
        if (!bookData.publisher && gbData.volumeInfo.publisher) {
          bookData.publisher = gbData.volumeInfo.publisher;
        }
        if (bookData.published_year === null) {
          const gy = /\d{4}/.exec(gbData.volumeInfo.publishedDate || '');
          if (gy) bookData.published_year = Number(gy[0]);
        }
      }
    } catch (gbErr: any) {
      console.error('Google Books lookup failed:', gbErr.message);
    }
  }

  // Check if we found any data
  if (!bookData.title && !bookData.author) {
    let finalErrorMessage = 'Book not found for the provided ISBN.';
    if (!googleApiKey || googleApiKey === 'YOUR_GOOGLE_BOOKS_API_KEY_HERE') {
      finalErrorMessage = 'Book not found via Open Library. Google Books API key is missing or invalid, so no fallback was attempted.';
    } else {
      finalErrorMessage = 'Book not found via Open Library and Google Books.';
    }
    throw new AppError(finalErrorMessage, 404);
  }

  res.json(bookData);
}));

// Create a new book
router.post('/', validateBook, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { title, author, isbn, description, categoryIds, publisher, published_year, shelf_location, notes } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<Book>(
      'INSERT INTO books (title, author, isbn, description, publisher, published_year, shelf_location, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
      [title, author, isbn || null, description || null, publisher ?? null, published_year ?? null, shelf_location ?? null, notes ?? null]
    );
    const newBook = rows[0];

    if (categoryIds && categoryIds.length > 0) {
      for (const categoryId of categoryIds) {
        await client.query(
          'INSERT INTO book_categories (book_id, category_id) VALUES ($1, $2)',
          [newBook.id, categoryId]
        );
      }
    }

    await client.query('COMMIT');
    res.status(201).json(newBook);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

// Update a book
router.put('/:id', validateBook, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { title, author, isbn, cover_image_path, description, categoryIds } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get the old book data to check for old cover image
    const { rows: oldBookRows } = await client.query<Book>('SELECT cover_image_path FROM books WHERE id = $1', [id]);

    if (oldBookRows.length === 0) {
      throw new AppError('Book not found', 404);
    }

    const oldCoverPath = oldBookRows[0].cover_image_path;
    const staleCover = oldCoverPath && oldCoverPath !== cover_image_path ? oldCoverPath : null;

    // Metadata columns are only touched when sent (older clients omit them; null/'' clears).
    const metaCols = (['publisher', 'published_year', 'shelf_location', 'notes'] as const).filter(f => req.body[f] !== undefined);
    const { rows } = await client.query<Book>(
      `UPDATE books SET title = $1, author = $2, isbn = $3, cover_image_path = $4, description = $5${metaCols.map((f, i) => `, ${f} = $${i + 7}`).join('')} WHERE id = $6 RETURNING *`,
      [title, author, isbn || null, cover_image_path || null, description || null, id, ...metaCols.map(f => req.body[f])]
    );

    const updatedBook = rows[0];

    // Update categories
    await client.query('DELETE FROM book_categories WHERE book_id = $1', [id]);

    if (categoryIds && categoryIds.length > 0) {
      for (const categoryId of categoryIds) {
        await client.query(
          'INSERT INTO book_categories (book_id, category_id) VALUES ($1, $2)',
          [id, categoryId]
        );
      }
    }

    await client.query('COMMIT');
    removeCover(staleCover);
    res.json(updatedBook);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

// Delete a book
router.delete('/:id', asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  // Get the book to check if it has a cover image
  const { rows: bookRows } = await query<Book>('SELECT cover_image_path FROM books WHERE id = $1', [id]);

  if (bookRows.length === 0) {
    throw new AppError('Book not found', 404);
  }

  const { rows: active } = await query<{ name: string }>(
    `SELECT m.name FROM loans l JOIN members m ON m.id = l.member_id
     WHERE l.book_id = $1 AND l.return_date IS NULL`, [id]);
  if (active.length) throw new AppError(`Book is on loan to ${active[0].name}. Return it first.`, 409);

  const { rowCount } = await query('DELETE FROM books WHERE id = $1', [id]);

  if (!rowCount || rowCount === 0) {
    throw new AppError('Book not found', 404);
  }

  removeCover(bookRows[0].cover_image_path);

  res.status(204).send();
}));

// Bulk import books from CSV
router.post('/bulk-import', csvUpload.single('file'), asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.file) {
    throw new AppError('CSV file is required', 400);
  }

  // Log file details for debugging
  console.log('CSV Upload Details:', {
    filename: req.file.originalname,
    mimetype: req.file.mimetype,
    size: req.file.size,
    bufferLength: req.file.buffer?.length,
  });

  let records: any[];
  try {
    records = parse(req.file.buffer, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true, // Handle UTF-8 BOM (Byte Order Mark) from Excel
      relax_column_count: true, // Allow rows with different column counts
      skip_records_with_error: true, // Skip malformed rows instead of failing
    });
    console.log(`Parsed ${records.length} records from CSV`);
  } catch (error) {
    console.error('CSV Parse Error:', error);
    throw new AppError(`Invalid CSV file format: ${error instanceof Error ? error.message : 'Unknown error'}`, 400);
  }

  if (!records || records.length === 0) {
    throw new AppError('CSV file is empty or contains no valid data rows', 400);
  }

  const LOCAL_COVER = /^\/uploads\/[\w.-]+$/;
  const errors: string[] = [];
  type Row = { line: number; title: string; author: string; isbn: string | null; description: string | null;
               meta: ReturnType<typeof normalizeBookMeta>; cover: string | null; downloaded: boolean; categories: string[] };
  const rows: Row[] = [];

  // 1. Validate rows and download covers BEFORE opening a transaction.
  for (const [index, record] of records.entries()) {
    const line = index + 2; // CSV line number (header is line 1)
    const { title, author, isbn, description, cover_image_path, cover_image_url, categories } = record;
    if (!title || !author) { errors.push(`Row ${line}: Missing required field (title/author)`); continue; }
    const cleanIsbn = isbn ? normalizeIsbn(String(isbn)) : null;
    if (cleanIsbn !== null && !isValidISBN(cleanIsbn)) { errors.push(`Row ${line}: Invalid ISBN (${isbn})`); continue; }
    let meta: Row['meta'];
    try { meta = normalizeBookMeta(record); } catch (err) { errors.push(`Row ${line}: ${(err as Error).message}`); continue; }
    let cover: string | null = null;
    let downloaded = false;
    const src = cover_image_url || cover_image_path;
    if (src && /^https?:\/\//i.test(src)) {
      try { cover = await downloadCover(src); downloaded = true; }
      catch (err) { errors.push(`Row ${line}: Cover download failed - ${(err as Error).message}`); }
    } else if (src && LOCAL_COVER.test(src)) {
      cover = src;
    }
    const row: Row = {
      line, title: String(title).trim(), author: String(author).trim(),
      isbn: cleanIsbn, description: description || null, meta, cover, downloaded,
      categories: typeof categories === 'string' ? categories.split(',').map((c: string) => c.trim()).filter(Boolean) : [],
    };
    rows.push(row);
  }

  // 2. Insert, one savepoint per row.
  const importedBooks: { id: number }[] = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const r of rows) {
      await client.query('SAVEPOINT row');
      try {
        const result = await client.query<{ id: number }>(
          `INSERT INTO books (title, author, isbn, description, cover_image_path, publisher, published_year, shelf_location, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (isbn) DO NOTHING RETURNING id`,
          [r.title, r.author, r.isbn, r.description, r.cover, r.meta.publisher ?? null, r.meta.published_year ?? null, r.meta.shelf_location ?? null, r.meta.notes ?? null]
        );
        if (result.rows.length === 0) {
          await client.query('ROLLBACK TO SAVEPOINT row');
          errors.push(`Row ${r.line}: Duplicate ISBN (${r.isbn})`);
          if (r.downloaded) removeCover(r.cover);
          continue;
        }
        const bookId = result.rows[0].id;
        for (const name of r.categories) {
          const existing = await client.query<{ id: number }>('SELECT id FROM categories WHERE LOWER(name) = LOWER($1)', [name]);
          const categoryId = existing.rows[0]?.id
            ?? (await client.query<{ id: number }>('INSERT INTO categories (name) VALUES ($1) RETURNING id', [name])).rows[0].id;
          await client.query('INSERT INTO book_categories (book_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [bookId, categoryId]);
        }
        await client.query('RELEASE SAVEPOINT row');
        importedBooks.push({ id: bookId });
      } catch (err: any) {
        await client.query('ROLLBACK TO SAVEPOINT row');
        errors.push(`Row ${r.line}: ${err.message}`);
        if (r.downloaded) removeCover(r.cover);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    rows.filter(r => r.downloaded).forEach(r => removeCover(r.cover));
    throw err;
  } finally {
    client.release();
  }

  res.status(errors.length ? 207 : 200).json({
    message: `${importedBooks.length} books imported${errors.length ? `, ${errors.length} issues` : ''}.`,
    importedBooks,
    errors,
  });
}));

// Upload book cover image
router.post('/:id/cover',
  (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.params.id) {
      return next(new AppError('Book ID required', 400));
    }
    next();
  },
  coverUpload.single('cover'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { id } = req.params;

    if (!req.file) {
      throw new AppError('No file uploaded', 400);
    }

    // Get the old cover path before updating
    const { rows: oldBookRows } = await query<Book>('SELECT cover_image_path FROM books WHERE id = $1', [id]);

    if (oldBookRows.length === 0) {
      // Delete the newly uploaded file since book doesn't exist
      removeCover(req.file.filename);
      throw new AppError('Book not found', 404);
    }

    const oldCoverPath = oldBookRows[0].cover_image_path;
    const cover_image_path = `/uploads/${req.file.filename}`;

    const { rows } = await query<Book>(
      'UPDATE books SET cover_image_path = $1 WHERE id = $2 RETURNING *',
      [cover_image_path, id]
    );

    removeCover(oldCoverPath);

    res.json(rows[0]);
  })
);

// Bulk delete books
router.post('/bulk-delete', authUtils.checkAdmin, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { bookIds } = req.body;

  if (!Array.isArray(bookIds) || bookIds.length === 0) {
    throw new AppError('Book IDs array is required', 400);
  }

  // Validate all IDs are numbers
  if (!bookIds.every(id => typeof id === 'number')) {
    throw new AppError('All book IDs must be numbers', 400);
  }

  const { rows: onLoan } = await query<{ title: string }>(
    `SELECT b.title FROM loans l JOIN books b ON b.id = l.book_id
     WHERE l.book_id = ANY($1) AND l.return_date IS NULL`, [bookIds]);
  if (onLoan.length) throw new AppError(`Cannot delete books on loan: ${onLoan.map(b => b.title).join(', ')}`, 409);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get all books to check for cover images
    const { rows: books } = await client.query<Book>(
      'SELECT id, cover_image_path FROM books WHERE id = ANY($1)',
      [bookIds]
    );

    // Delete books (categories will be cascade deleted)
    const { rowCount } = await client.query(
      'DELETE FROM books WHERE id = ANY($1)',
      [bookIds]
    );

    await client.query('COMMIT');
    books.forEach(b => removeCover(b.cover_image_path));
    res.json({
      message: `Successfully deleted ${rowCount} books`,
      deletedCount: rowCount
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

// Bulk add categories
router.post('/bulk-add-categories', authUtils.checkAdmin, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { bookIds, categoryIds } = req.body;

  if (!Array.isArray(bookIds) || bookIds.length === 0) {
    throw new AppError('Book IDs array is required', 400);
  }

  if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
    throw new AppError('Category IDs array is required', 400);
  }

  // Validate all IDs are numbers
  if (!bookIds.every(id => typeof id === 'number') || !categoryIds.every(id => typeof id === 'number')) {
    throw new AppError('All IDs must be numbers', 400);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let addedCount = 0;
    for (const bookId of bookIds) {
      for (const categoryId of categoryIds) {
        // Use ON CONFLICT to avoid duplicate entries
        const result = await client.query(
          `INSERT INTO book_categories (book_id, category_id)
           VALUES ($1, $2)
           ON CONFLICT (book_id, category_id) DO NOTHING
           RETURNING *`,
          [bookId, categoryId]
        );
        if (result.rowCount && result.rowCount > 0) {
          addedCount++;
        }
      }
    }

    await client.query('COMMIT');
    res.json({
      message: `Successfully added ${addedCount} category associations`,
      addedCount
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

// Bulk remove categories
router.post('/bulk-remove-categories', authUtils.checkAdmin, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { bookIds, categoryIds } = req.body;

  if (!Array.isArray(bookIds) || bookIds.length === 0) {
    throw new AppError('Book IDs array is required', 400);
  }

  if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
    throw new AppError('Category IDs array is required', 400);
  }

  // Validate all IDs are numbers
  if (!bookIds.every(id => typeof id === 'number') || !categoryIds.every(id => typeof id === 'number')) {
    throw new AppError('All IDs must be numbers', 400);
  }

  const { rowCount } = await query(
    'DELETE FROM book_categories WHERE book_id = ANY($1) AND category_id = ANY($2)',
    [bookIds, categoryIds]
  );

  res.json({
    message: `Successfully removed ${rowCount} category associations`,
    removedCount: rowCount
  });
}));

export default router;
