import { newChallenge, MarketChoice } from '@/lib/challenge';

export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const market: MarketChoice = ['US', 'TH', 'BOTH'].includes(body.market) ? body.market : 'US';
  try {
    const c = await newChallenge({ market, earnings: body.earnings === true, mode: body.mode === 2 ? 2 : 1 });
    // `market` is not sent: with BOTH it would hint at the stock. The chart is all you get.
    return Response.json({ token: c.token, chart: c.chart }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503 });
  }
}
