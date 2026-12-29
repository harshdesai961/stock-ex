// Email settings (docs/EMAIL.md). The SMTP login is secret and lives in the root .env
// (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM); each app passes
// its validated values in. This file holds the non-secret wording and timings.

export const EMAIL_SETTINGS = {
  productName: 'stock-ex',
  /** How long a verification link works, in seconds (Better Auth's expiresIn). */
  verificationLinkSeconds: 60 * 60 * 24,
  /** How long a password-reset link works, in seconds. */
  resetLinkSeconds: 60 * 60,
  /** How long an account-deletion link works, in seconds. */
  deleteLinkSeconds: 60 * 60,
  subjects: {
    verify: 'Confirm your email for stock-ex',
    reset: 'Reset your stock-ex password',
    existing: 'Someone tried to sign up with your email',
    deleteAccount: 'Confirm deleting your stock-ex account',
    inactive: 'Your stock-ex account will be deleted soon',
  },
} as const;

export interface SmtpConfig {
  host: string;
  port: number;
  /** true: TLS from the start (465). false: plain then STARTTLS (587). */
  secure: boolean;
  /** Refuse to send unless STARTTLS succeeds, so logins and links never cross a network in clear. */
  requireTLS: boolean;
  auth?: { user: string; pass: string };
  from: string;
}

/** The email variables every app's env schema has. */
export interface MailEnv {
  NODE_ENV: 'development' | 'test' | 'production';
  SMTP_HOST?: string | undefined;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  EMAIL_FROM: string;
}

/** A mail server on this machine (Mailpit, the end-to-end tests): nothing crosses a network. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

/** The SMTP settings, or undefined when SMTP_HOST is empty. */
export function smtpConfig(env: MailEnv): SmtpConfig | undefined {
  if (!env.SMTP_HOST) return undefined;
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: !env.SMTP_SECURE && !LOOPBACK.has(env.SMTP_HOST),
    ...(env.SMTP_USER && env.SMTP_PASSWORD
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
    from: env.EMAIL_FROM,
  };
}
