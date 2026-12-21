// GET /api/account/export: "Download my data" (spec 8 and 12.3, docs/PERSISTENCE_PLAN.md P12).
// The account comes only from the session cookie. Other sites can trigger the download but can't
// read it (no CORS), and a plain GET changes nothing. Three downloads an hour per account.
import { consumeRateLimit, exportAccount } from '@stock-ex/db';
import { getAuth } from '@/lib/auth';
import { getDb } from '@/lib/db';

const NO_STORE = { 'Cache-Control': 'no-store' };
const HOUR_MS = 60 * 60 * 1000;
const PER_HOUR = 3;

export async function GET(request: Request): Promise<Response> {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { error: 'Log in to download your data.' },
      { status: 401, headers: NO_STORE },
    );
  }
  const db = getDb();
  if (!(await consumeRateLimit(db, `export:${session.user.id}`, HOUR_MS, PER_HOUR))) {
    return Response.json(
      { error: 'You can download your data three times an hour. Try again later.' },
      { status: 429, headers: { ...NO_STORE, 'Retry-After': '3600' } },
    );
  }
  const data = await exportAccount(db, session.user.id);
  if (!data) {
    return Response.json({ error: 'Account not found.' }, { status: 404, headers: NO_STORE });
  }
  const day = data.generatedAt.slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      ...NO_STORE,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="stock-ex-my-data-${day}.json"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
