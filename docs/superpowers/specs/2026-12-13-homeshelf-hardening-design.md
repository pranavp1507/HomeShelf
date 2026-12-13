# HomeShelf Hardening & Feature Design

Date: 2026-12-13
Status: Approved (design), pending implementation

## Context

HomeShelf is publicly reachable through Pangolin. The running server is `server/src/**/*.ts` compiled to `dist/` (see `server/Dockerfile`). Code review on 2026-12-13 found unauthenticated endpoints that expose member PII, a broken role model, data-integrity bugs, and dead code.

Decisions made with the owner:
- **Exposure:** public. Security fixes ship first.
- **Role model:** admins manage everything. Users with the `member` role are read-only. They can browse the catalog, see their own loans and change their own password.
- **Feature scope:** loan improvements, SMTP email, book metadata with barcode scanning, and account self-service.

## Goals

1. No data readable without authentication, except `/api/auth/setup-status` and `/uploads/*` cover images.
2. Only admins can mutate data. The exception is a member changing their own password.
3. Book availability always matches loans. No double loans, no orphaned "unavailable" books.
4. Bulk imports report exactly what was persisted.
5. Password reset and overdue reminders work in production over SMTP.
6. Remove dead code. CI gates image publishing on tests.

## Non-goals

- Refresh tokens and cookie-based auth. Revisit if 7-day sessions prove insufficient.
- Reading status, ratings and reviews.
- Private-IP blocking for CSV cover downloads. Only admins can trigger downloads, and admins already control the host.
- Barcode scanning on browsers without `BarcodeDetector`. The scan button is hidden there.

## Phase 0 — Security

### 0.1 Authentication on all API reads
In `server/src/index.ts`, mount `/api/auth` first, then `app.use('/api', authenticateToken)`, then the remaining routers. Remove the now-redundant per-route `authenticateToken` calls.

### 0.2 Admin-only writes
Add an app-level middleware after authentication: `if (req.method !== 'GET' && req.method !== 'HEAD') return checkAdmin(req, res, next)`. It applies to every router mounted after it, which is everything except `/api/auth`. Routes under `/api/auth` that need a login (change own password) call `authenticateToken` themselves.

### 0.3 Member scoping
- `GET /api/members` and `GET /api/members/:id` are admin-only.
- For a member, `GET /api/loans` is forced to `member_id = <linked member id>`. A member with no linked member gets an empty list.
- `GET /api/users` is already admin-only.
- `GET /api/export/*` is already admin-only.
- Dashboard counts are not PII and stay visible to members.
- The client hides admin-only nav items, buttons and forms for members.

### 0.4 JWT secret
Remove the default in `config/index.ts`. In `index.ts`, exit if `JWT_SECRET` is missing. In production, also exit if it is shorter than 32 characters.

### 0.5 Token status codes
- `authenticateToken` returns 401 for a missing, invalid or expired token.
- `checkAdmin` returns 403.
- Client `apiFetch` clears the session and redirects only on 401. A 403 response is passed to the caller, which shows the error.

### 0.6 Rate limits
- `loginLimiter` (10 per 15 min, `skipSuccessfulRequests: true`) on `POST /api/auth/login`, `/forgot-password` and `/reset-password`.
- `setup-status` has no limiter.
- `apiLimiter` is 1000 per 15 min.

### 0.7 CSV cover download
- Bulk import is admin-only (via 0.2).
- Downloads run before the DB transaction, with a 10 s timeout and `maxContentLength: 5 MB`.
- The response `content-type` must be one of `image/jpeg`, `image/png`, `image/gif` or `image/webp`.
- The file extension comes from the content-type, never from the URL.
- Accept a local `cover_image_path` value only when it matches `^/uploads/[\w.-]+$`.

## Phase 1 — Data integrity

### 1.1 One active loan per book
- Migration adds a partial unique index `loans_one_active_per_book ON loans(book_id) WHERE return_date IS NULL`.
- The migration fails with a clear message if any book currently has two or more active loans.
- Borrow does `UPDATE books SET available = false WHERE id = $1 AND available RETURNING id`, inside the transaction.
- No row returned: 404 if the book does not exist, otherwise 409.

### 1.2 Availability is loan-owned
- `PUT /api/books/:id` ignores `available`.
- Remove `POST /api/books/bulk-update-availability` and its button in `BulkActionsToolbar`.
- A migration resyncs `books.available` from active loans once.

### 1.3 Deletes with active loans
- `DELETE /members/:id`, `DELETE /books/:id` and `POST /books/bulk-delete` return 409 when an active loan exists.
- The error message names the blocking loan or loans.
- Returned-loan history still cascades on delete. That is current behavior and stays.

### 1.4 Import transactions
Book and member bulk imports wrap each row in `SAVEPOINT row` / `RELEASE` / `ROLLBACK TO row`. A failed row is recorded in `errors` and the next row continues. Row numbers use the CSV line number (`index + 2`) in both imports.

### 1.5 ISBN normalization
- Add `normalizeIsbn(s) = s.replace(/[-\s]/g, '').toUpperCase()`.
- Apply it in `validateBook`, in bulk import, and in the lookup endpoint.
- A migration normalizes existing rows. It first checks for collisions and aborts with a list of the colliding ids.

### 1.6 Invalid parameters
The error handler maps Postgres error `22P02` (invalid text representation) to 400 `Invalid parameter`. The generic 500 response no longer echoes `err.message` in production.

### 1.7 Cover file cleanup
In `PUT /books/:id` and `POST /books/:id/cover`, unlink the old file after `COMMIT` or after the successful update.

### 1.8 User ↔ member link
- Migration adds `members.user_id INTEGER NULL UNIQUE REFERENCES users(id) ON DELETE SET NULL`.
- It backfills `user_id` where `members.email = users.username || '@library.app'`.
- `POST /auth/register` sets `user_id` on the member it creates.
- The admin member form can link a member to a user.

## Phase 2 — Cleanup & CI

- Delete `server/index.js`, `server/index.js.backup`, `server/db.js`, `server/authUtils.js`, `server/routes/`, `server/middleware/`, `server/utils/`, `server/src/repositories/`, `server/src/services/`, `server/src/config/sentry.ts` and `SENTRY_SETUP.md`.
- Update `__tests__/utils/fileUpload.test.ts`, which imports `../authUtils`.
- `start.sh`: drop the `sleep 10` lines and run `node-pg-migrate up` directly. The `migrate` script loses its `sleep 10;` prefix. Compose `depends_on: condition: service_healthy` already gates startup.
- CI (`.github/workflows/docker-publish.yml`) adds a `test` job before the build job. It runs `pnpm install && pnpm test` in `server/` with a `postgres:16-alpine` service, and `pnpm test:run` in `client/`.
- DB-invariant tests (1.1, 1.3, 1.4) live in `server/__tests__/db/` and run against real Postgres using `TEST_DATABASE_URL`. They are skipped when that variable is unset.

## Phase 3 — Accounts & email

### 3.1 Change own password
`PUT /api/auth/password { currentPassword, newPassword }` requires authentication and works for any role. It verifies the current password and requires at least 8 characters for the new one. The client adds a "Change password" item to the user menu.

### 3.2 Session length
Add a `JWT_EXPIRES_IN` setting, default `7d`, used by `generateToken`.

### 3.3 Mailer
- New dependency: `nodemailer`.
- `server/src/utils/mailer.ts` exports `sendMail(to, subject, text)`. It does nothing (logs only) when `ENABLE_EMAIL_NOTIFICATIONS !== 'true'` or `SMTP_HOST` is unset.
- Plain-text mail only.

### 3.4 Password reset email
- `forgot-password` looks up the user's linked member email.
- If the email exists and does not end in `@library.app`, it sends `${CLIENT_URL}/reset-password?token=…`.
- The response stays identical either way, to prevent enumeration.
- The dev-mode token echo stays.
- Minimum new password length becomes 8 everywhere.

### 3.5 Reminders
- Replace the `OVERDUE_CHECK_INTERVAL` cron with `REMINDER_CRON`, default `0 9 * * *`.
- A migration adds `loans.reminded_at TIMESTAMPTZ NULL`.
- The job selects active loans where `due_date < now() + interval '2 days'` and `(reminded_at IS NULL OR reminded_at < now() - interval '3 days')`. It skips members whose email ends in `@library.app`.
- Each email is either due-soon or overdue, decided by `due_date < now()`. The job sets `reminded_at = now()` after each successful send.
- `reminded_at` resets to NULL on renew.

## Phase 4 — Loans

- `LOAN_PERIOD_DAYS`, default 14.
- `POST /loans/borrow` accepts an optional `due_date` (ISO date, must be in the future). Without it, the due date is now plus `LOAN_PERIOD_DAYS`.
- `POST /loans/:id/renew { due_date? }`: active loans only. The new due date is either the given date or `GREATEST(now(), due_date) + LOAN_PERIOD_DAYS`. Returns the updated loan.
- `GET /loans` accepts `book_id` and `member_id` filters and returns `book_id`, `member_id` and `member_email` in the rows.
- Client:
  - `LoanManager` gets a due-date input.
  - `LoanHistory` takes optional `bookId` and `memberId` props and gets a Renew button for admins.
  - It is embedded in `BookDetailModal` and in a member detail view.
  - The member role sees a "My loans" page, which is `LoanHistory` without filters, since the server already scopes it.

## Phase 5 — Metadata & scanning

- Migration adds `publisher VARCHAR(255)`, `published_year SMALLINT`, `shelf_location VARCHAR(100)` and `notes TEXT` to `books`.
- Create, update, CSV import and export handle the new columns.
- Lookup fills `publisher` and `published_year` from Open Library (`publishers[0].name`, year from `publish_date`), with Google Books as fallback.
- `GET /books` also searches `shelf_location` and accepts `sortBy=created_at`.
- Client:
  - `BookForm` gets the new fields.
  - `BookDetailModal` shows them.
  - New `components/IsbnScanner.tsx` uses `BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] })` on a `getUserMedia` video stream and returns the first code.
  - The scanner is rendered only when `'BarcodeDetector' in window`.
  - It is used in `BookForm`, where a scan fills the ISBN and triggers lookup.
  - It is also used in a "Quick checkout" action: scan, `GET /books?search=<isbn>`, open the borrow dialog for the exact ISBN match, or show "not found".

## Error handling summary

| Case | Status |
|------|--------|
| No/invalid/expired token | 401 |
| Wrong role | 403 |
| Malformed id | 400 |
| Book already on loan / delete with active loan | 409 |
| Duplicate ISBN/email | 409 (existing) |

## Testing

- Each phase adds route tests to the existing jest/supertest suite, which mocks `db`. They cover the auth matrix (anon / member / admin by endpoint class), the 401/403 split, `normalizeIsbn`, borrow, renew and due-date logic, and reminder selection.
- DB-invariant tests run against real Postgres (see Phase 2).
- Client: vitest for `apiFetch` 401 vs 403 behavior, plus member-role UI hiding.
- Manual smoke test after each deploy: anon `curl /api/members` returns 401, login works, borrow and return work.

## Rollout

Each phase is a separate commit series and image publish. Phase 0 ships alone, as soon as possible. Back up the DB (`backup.sh`) before the Phase 1 migrations.
