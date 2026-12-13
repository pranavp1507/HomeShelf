/**
 * Configuration module - loads and validates environment variables
 */

import dotenv from 'dotenv';

dotenv.config();

export interface Config {
  // Server configuration
  nodeEnv: string;
  port: number;

  // Database configuration
  databaseUrl: string;

  // Authentication
  jwtSecret: string;
  jwtExpiresIn: string;

  // CORS
  clientUrl: string;

  // External APIs
  googleBooksApiKey?: string;

  // Monitoring
  sentryDsn?: string;

  // Email configuration
  emailNotificationsEnabled: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  smtpFrom?: string;

  // Features
  overdueChecksEnabled: boolean;
  reminderCron: string;
  loanPeriodDays: number;

  // Branding
  libraryName: string;
  libraryLogo?: string;
}

const config: Config = {
  // Server configuration
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3001', 10),

  // Database configuration
  databaseUrl: process.env.DATABASE_URL || 'postgres://user:password@localhost:5432/library',

  // Authentication
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',

  // CORS
  clientUrl: process.env.CLIENT_URL || 'http://localhost:3000',

  // External APIs
  googleBooksApiKey: process.env.GOOGLE_BOOKS_API_KEY,

  // Monitoring
  sentryDsn: process.env.SENTRY_DSN,

  // Email configuration
  emailNotificationsEnabled: process.env.ENABLE_EMAIL_NOTIFICATIONS === 'true',
  smtpHost: process.env.SMTP_HOST,
  smtpPort: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : undefined,
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER,
  smtpPassword: process.env.SMTP_PASSWORD,
  smtpFrom: process.env.SMTP_FROM,

  // Features
  overdueChecksEnabled: process.env.ENABLE_OVERDUE_CHECKS !== 'false',
  reminderCron: process.env.REMINDER_CRON || '0 9 * * *',
  loanPeriodDays: Number(process.env.LOAN_PERIOD_DAYS) > 0 ? Math.floor(Number(process.env.LOAN_PERIOD_DAYS)) : 14,

  // Branding
  libraryName: process.env.LIBRARY_NAME || 'Library Management System',
  libraryLogo: process.env.LIBRARY_LOGO
};

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is required but not set in environment variables');
}

export function assertSecureConfig(c: Pick<Config, 'jwtSecret' | 'nodeEnv'>): string | null {
  if (!c.jwtSecret) return 'JWT_SECRET is not set';
  if (c.nodeEnv === 'production' && c.jwtSecret.length < 32) return 'JWT_SECRET must be at least 32 characters in production';
  return null;
}

export default config;
