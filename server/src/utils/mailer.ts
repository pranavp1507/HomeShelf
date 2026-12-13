import nodemailer, { Transporter } from 'nodemailer';
import config from '../config';

let transport: Transporter | null = null;

export function mailEnabled(): boolean {
  return config.emailNotificationsEnabled && !!config.smtpHost;
}

/** Returns true only if the mail was handed to the SMTP server. Never throws; never logs the body. */
export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  if (!mailEnabled()) {
    console.log(`[mail disabled] to=${to} subject="${subject}"`);
    return false;
  }
  try {
    transport ??= nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort ?? 587,
      secure: !!config.smtpSecure,
      auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPassword } : undefined,
    });
    await transport.sendMail({ from: config.smtpFrom || config.smtpUser, to, subject, text });
    return true;
  } catch (err) {
    console.error('[mail] send failed:', (err as Error).message);
    return false;
  }
}
