import { createServer, type Server, type Socket } from 'node:net';

// A tiny mail server for the end-to-end tests: it accepts every email the web app sends and lets
// a test read it. The app uses its real mailer (packages/mail), so the tests cover the whole way
// from a button to the link in the inbox. Plain SMTP on this machine only; it delivers nothing.

interface Email {
  to: string;
  subject: string;
  text: string;
}

const header = (headers: string, name: string) =>
  headers
    .replace(/\r\n[ \t]+/g, ' ')
    .split('\r\n')
    .find((line) => line.toLowerCase().startsWith(`${name}:`))
    ?.slice(name.length + 1)
    .trim() ?? '';

/** Splits "headers, blank line, body". */
function split(part: string): [headers: string, body: string] {
  const at = part.indexOf('\r\n\r\n');
  return at < 0 ? [part, ''] : [part.slice(0, at), part.slice(at + 4)];
}

function decode(body: string, encoding: string): string {
  if (encoding === 'base64') return Buffer.from(body, 'base64').toString('utf8');
  if (encoding !== 'quoted-printable') return body;
  const bytes = body
    .replace(/=\r\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}

/** The plain-text part of a message as nodemailer writes it (text and HTML alternatives). */
function parse(to: string, raw: string): Email {
  const [headers, body] = split(raw);
  const boundary = /boundary="([^"]+)"/.exec(headers)?.[1];
  const parts = boundary ? body.split(`--${boundary}`).map((p) => split(p.trimStart())) : [];
  const [partHeaders, partBody] = parts.find(([h]) =>
    header(h, 'content-type').startsWith('text/plain'),
  ) ?? [headers, body];
  return {
    to,
    subject: header(headers, 'subject'),
    text: decode(partBody, header(partHeaders, 'content-transfer-encoding').toLowerCase()),
  };
}

export class Mailbox {
  private readonly emails: Email[] = [];
  private readonly sockets = new Set<Socket>();
  private readonly server: Server = createServer((socket) => {
    this.converse(socket);
  });

  listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', resolve);
    });
  }

  close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    return new Promise((resolve) => {
      this.server.close(() => {
        resolve();
      });
    });
  }

  /** The link in the next email to `to` with this subject. Each email is handed out once. */
  async link(to: string, subject: string, timeoutMs = 20_000): Promise<string> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const at = this.emails.findIndex((e) => e.to === to && e.subject === subject);
      const [email] = at < 0 ? [] : this.emails.splice(at, 1);
      if (email) {
        const url = /https?:\/\/\S+/.exec(email.text)?.[0];
        if (!url) throw new Error(`The email "${subject}" has no link.`);
        return url;
      }
      if (Date.now() > end) {
        throw new Error(
          `No email "${subject}" arrived. If the tests reused a running \`pnpm dev\`, its emails ` +
            'go elsewhere: stop it, or set E2E_PORT (docs/DEVELOPMENT.md).',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Just enough SMTP (RFC 5321) for nodemailer. */
  private converse(socket: Socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setEncoding('latin1');
    let pending = '';
    let to = '';
    let inData = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 stock-ex test mailbox');
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      for (;;) {
        const stop = inData ? '\r\n.\r\n' : '\r\n';
        const at = pending.indexOf(stop);
        if (at < 0) return;
        const text = pending.slice(0, at);
        pending = pending.slice(at + stop.length);
        if (inData) {
          // A line that starts with a dot is sent with two (dot-stuffing).
          this.emails.push(parse(to, text.replace(/\r\n\.\./g, '\r\n.')));
          inData = false;
          say('250 kept');
          continue;
        }
        const command = text.slice(0, 4).toUpperCase();
        if (command === 'RCPT') to = /<([^>]*)>/.exec(text)?.[1] ?? '';
        if (command === 'DATA') {
          inData = true;
          say('354 go on');
        } else if (command === 'QUIT') {
          say('221 bye');
          socket.end();
        } else {
          say('250 ok');
        }
      }
    });
  }
}
