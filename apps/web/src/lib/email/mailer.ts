import { createMailer, type EmailMessage, type SendEmail } from '@stock-ex/mail';
import { serverEnv } from '../env';

let send: SendEmail | undefined;

/** Sends one email over SMTP, or to the development outbox (packages/mail, docs/EMAIL.md). */
export function sendEmail(message: EmailMessage): Promise<void> {
  send ??= createMailer(serverEnv());
  return send(message);
}
