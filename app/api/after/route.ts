import { afterChart, unseal } from '@/lib/challenge';

export const maxDuration = 60;

// Post-trade review: only reached with a token the user already decided on.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (typeof body.token !== 'string') return Response.json({ error: 'bad request' }, { status: 400 });
  let pick;
  try {
    pick = unseal(body.token);
  } catch {
    return Response.json({ error: 'bad token' }, { status: 400 });
  }
  try {
    return Response.json(await afterChart(pick), { headers: { 'Cache-Control': 'private, max-age=3600' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503 });
  }
}
