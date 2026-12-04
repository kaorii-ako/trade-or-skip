import { build, unseal } from '@/lib/challenge';

export const maxDuration = 60;

// Day 0 only leaves the server here, after the decision is posted.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (!['long', 'short', 'skip'].includes(body.decision) || typeof body.token !== 'string')
    return Response.json({ error: 'bad request' }, { status: 400 });
  let pick;
  try {
    pick = unseal(body.token);
  } catch {
    return Response.json({ error: 'bad token' }, { status: 400 });
  }
  try {
    const r = await build(pick, true);
    // Same token always reveals the same past day, so it's safe for the browser to cache.
    return Response.json(r, { headers: { 'Cache-Control': 'private, max-age=86400' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503 });
  }
}
