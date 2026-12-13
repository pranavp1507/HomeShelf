import express, { Request, Response, NextFunction, RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import addRequestId from 'express-request-id';
import config from './config';
import { uploadsDir } from './utils/fileUpload';
import { authenticateToken, adminForWrites } from './utils/authUtils';
import { errorHandler, notFound } from './middleware/errorHandler';
import authRoutes from './routes/auth';
import booksRoutes from './routes/books';
import membersRoutes from './routes/members';
import loansRoutes from './routes/loans';
import categoriesRoutes from './routes/categories';
import usersRoutes from './routes/users';
import dashboardRoutes from './routes/dashboard';
import exportRoutes from './routes/export';
import systemRoutes from './routes/system';

const passthrough: RequestHandler = (_req, _res, next) => next();

export function createApp(): express.Application {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = ['http://localhost:3000', 'http://localhost:5173', 'https://local.test', config.clientUrl].filter(Boolean);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins.includes(origin) || config.nodeEnv !== 'production') return cb(null, true);
      cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
    optionsSuccessStatus: 200,
  }));
  app.use(addRequestId());
  app.use((req: any, res: Response, next: NextFunction) => { res.setHeader('X-Request-ID', req.id); next(); });
  app.use('/uploads', express.static(uploadsDir));

  app.get('/', (_req: Request, res: Response) => { res.json({ message: 'HomeShelf API', version: '1.0.0' }); });

  // Public + self-limited auth routes (login limiter lives in routes/auth.ts)
  app.use('/api/auth', authRoutes);

  // Everything else: rate limit, then require a valid token, then admin for writes.
  const apiLimiter = config.nodeEnv === 'test'
    ? passthrough
    : rateLimit({ windowMs: 15 * 60 * 1000, max: 1000, standardHeaders: true, legacyHeaders: false });
  app.use('/api', apiLimiter, authenticateToken, adminForWrites);

  app.use('/api/books', booksRoutes);
  app.use('/api/members', membersRoutes);
  app.use('/api/loans', loansRoutes);
  app.use('/api/categories', categoriesRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/export', exportRoutes);
  app.use('/api/system', systemRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
