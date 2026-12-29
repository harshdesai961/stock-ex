import { describe, expect, it } from 'vitest';
import { smtpConfig, type MailEnv } from './config.js';

const env = (values: Partial<MailEnv>): MailEnv => ({
  NODE_ENV: 'production',
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  EMAIL_FROM: 'stock-ex <no-reply@example.com>',
  ...values,
});

describe('smtpConfig', () => {
  it('is undefined without a host', () => {
    expect(smtpConfig(env({}))).toBeUndefined();
  });

  it('requires STARTTLS for any server across a network', () => {
    for (const SMTP_HOST of ['smtp.example.com', '10.0.0.5', 'localhost.example.com']) {
      expect(smtpConfig(env({ SMTP_HOST }))?.requireTLS).toBe(true);
    }
  });

  it('lets a mail server on this machine go without TLS', () => {
    for (const SMTP_HOST of ['localhost', '127.0.0.1', '::1']) {
      expect(smtpConfig(env({ SMTP_HOST }))?.requireTLS).toBe(false);
    }
  });

  it('uses TLS from the first byte when asked, with no upgrade', () => {
    const config = smtpConfig(env({ SMTP_HOST: 'smtp.example.com', SMTP_SECURE: true }));
    expect(config).toMatchObject({ secure: true, requireTLS: false });
  });
});
