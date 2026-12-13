const sendMailMock = jest.fn(async (_m: unknown) => ({}));
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: sendMailMock })) }));
import config from '../../src/config';
import { sendMail } from '../../src/utils/mailer';

it('is a no-op returning false when disabled', async () => {
  config.emailNotificationsEnabled = false;
  expect(await sendMail('a@x.io', 's', 't')).toBe(false);
  expect(sendMailMock).not.toHaveBeenCalled();
});

it('sends when enabled', async () => {
  Object.assign(config, { emailNotificationsEnabled: true, smtpHost: 'smtp.test', smtpFrom: 'lib@x.io' });
  expect(await sendMail('a@x.io', 'Subj', 'Body')).toBe(true);
  expect(sendMailMock).toHaveBeenCalledWith({ from: 'lib@x.io', to: 'a@x.io', subject: 'Subj', text: 'Body' });
});

it('returns false when the transport throws', async () => {
  sendMailMock.mockRejectedValueOnce(new Error('down'));
  expect(await sendMail('a@x.io', 's', 't')).toBe(false);
});
