import { describe, expect, it } from 'vitest';
import { maskEmail } from './mailer.js';
import { deleteAccountEmail, escapeHtml, inactiveAccountEmail } from './templates.js';

describe('email templates', () => {
  it('escapes names in the HTML part', () => {
    const mail = deleteAccountEmail('a@b.co', '<b>Asha</b>', 'https://example.test/x?token=t');
    expect(mail.html).toContain(escapeHtml('<b>Asha</b>'));
    expect(mail.html).not.toContain('<b>Asha</b>');
    expect(mail.text).toContain('https://example.test/x?token=t');
    expect(mail.text).toMatch(/1 hour/);
  });

  it('gives the inactivity notice a deletion date in India time and no token', () => {
    // 18:30 UTC on 16 January is already 17 January in India.
    const mail = inactiveAccountEmail(
      'a@b.co',
      'Asha',
      'https://example.test/login',
      new Date('2027-01-16T18:30:00Z'),
    );
    expect(mail.text).toContain('17 January 2027');
    expect(mail.text).toContain('https://example.test/login');
    expect(mail.text).not.toMatch(/token/i);
  });

  it('masks addresses for logs', () => {
    expect(maskEmail('player@example.com')).toBe('p***@example.com');
  });
});
