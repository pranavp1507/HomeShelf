/**
 * Input validation middleware
 * Provides reusable validation functions for request data
 */

import { Response, NextFunction } from 'express';
import { filterXSS } from 'xss';
import { AuthRequest } from '../types/express';
import { AppError } from './errorHandler';

export const MIN_PASSWORD_LENGTH = 8;

/**
 * Validate email format
 */
export const isValidEmail = (email: string): boolean => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

/**
 * Validate ISBN format (ISBN-10 or ISBN-13)
 */
export const isValidISBN = (isbn: string): boolean => {
  const isbn10Regex = /^(?:\d{9}X|\d{10})$/;
  const isbn13Regex = /^\d{13}$/;
  const cleanISBN = isbn.replace(/[-\s]/g, '');
  return isbn10Regex.test(cleanISBN) || isbn13Regex.test(cleanISBN);
};

/**
 * Normalize ISBN: strip hyphens/spaces and uppercase (ISBN-10 check digit X)
 */
export const normalizeIsbn = (isbn: string): string => isbn.replace(/[-\s]/g, '').toUpperCase();

/**
 * Sanitize string input (trim and prevent XSS)
 * Enhanced with xss library for comprehensive protection against:
 * - Script injection
 * - Event handler attributes
 * - Encoded characters
 * - CSS injection
 */
export const sanitizeString = (str: any): any => {
  if (typeof str !== 'string') return str;

  // Use xss library for comprehensive sanitization
  return filterXSS(str.trim(), {
    whiteList: {}, // No HTML tags allowed
    stripIgnoreTag: true, // Remove all tags
    stripIgnoreTagBody: ['script', 'style'], // Remove script and style content
  });
};

/**
 * Validation middleware for book creation/update
 */
export const validateBook = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { title, author, isbn } = req.body;

  if (!title || typeof title !== 'string' || title.trim().length === 0) {
    return next(new AppError('Title is required and must be a non-empty string', 400));
  }

  if (!author || typeof author !== 'string' || author.trim().length === 0) {
    return next(new AppError('Author is required and must be a non-empty string', 400));
  }

  if (isbn) {
    const clean = normalizeIsbn(String(isbn));
    if (!isValidISBN(clean)) return next(new AppError('Invalid ISBN format. Must be ISBN-10 or ISBN-13', 400));
    req.body.isbn = clean;
  }

  // Sanitize inputs
  req.body.title = sanitizeString(title);
  req.body.author = sanitizeString(author);

  next();
};

/**
 * Validation middleware for member creation/update
 */
export const validateMember = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { name, email, phone } = req.body;

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return next(new AppError('Name is required and must be a non-empty string', 400));
  }

  if (!email || !isValidEmail(email)) {
    return next(new AppError('Valid email is required', 400));
  }

  if (phone && typeof phone !== 'string') {
    return next(new AppError('Phone must be a string', 400));
  }

  // Sanitize inputs
  req.body.name = sanitizeString(name);
  req.body.email = sanitizeString(email).toLowerCase();
  if (phone) req.body.phone = sanitizeString(phone);

  next();
};

/**
 * Validation middleware for user registration/creation
 */
export const validateUser = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { username, password, role } = req.body;

  if (!username || typeof username !== 'string' || username.trim().length < 3) {
    return next(new AppError('Username is required and must be at least 3 characters', 400));
  }

  if (req.method === 'POST' && (!password || typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH)) {
    return next(new AppError(`Password is required and must be at least ${MIN_PASSWORD_LENGTH} characters`, 400));
  }

  if (role && !['admin', 'member'].includes(role)) {
    return next(new AppError('Role must be either "admin" or "member"', 400));
  }

  // Sanitize inputs
  req.body.username = sanitizeString(username);

  next();
};

/**
 * Validation middleware for category creation/update
 */
export const validateCategory = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { name } = req.body;

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return next(new AppError('Category name is required and must be a non-empty string', 400));
  }

  // Sanitize input
  req.body.name = sanitizeString(name);

  next();
};

/**
 * Validation middleware for loan operations
 */
export const validateLoan = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { book_id, member_id } = req.body;

  if (!book_id || typeof book_id !== 'number' || book_id <= 0) {
    return next(new AppError('Valid book_id is required', 400));
  }

  if (req.path.includes('borrow') && (!member_id || typeof member_id !== 'number' || member_id <= 0)) {
    return next(new AppError('Valid member_id is required for borrowing', 400));
  }

  next();
};

/**
 * Validation middleware for pagination parameters
 */
export const validatePagination = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  const { page, limit } = req.query;

  if (page) {
    const pageNum = parseInt(page as string, 10);
    if (isNaN(pageNum) || pageNum < 1) {
      return next(new AppError('Page must be a positive integer', 400));
    }
  }

  if (limit) {
    const limitNum = parseInt(limit as string, 10);
    if (isNaN(limitNum) || limitNum < 1 || limitNum > 1000) {
      return next(new AppError('Limit must be between 1 and 1000', 400));
    }
  }

  next();
};
