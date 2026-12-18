// Outgoing email for the web app (auth emails) and the game server (inactivity notices).
// Server-only: never import this from browser code.
export { EMAIL_SETTINGS, smtpConfig, type MailEnv, type SmtpConfig } from './config.js';
export { createMailer, maskEmail, type SendEmail } from './mailer.js';
export {
  deleteAccountEmail,
  escapeHtml,
  existingAccountEmail,
  inactiveAccountEmail,
  resetPasswordEmail,
  verificationEmail,
  type EmailMessage,
} from './templates.js';
