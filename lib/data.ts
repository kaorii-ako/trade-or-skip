import 'server-only';
import { Bar, Market, TZ, localParts } from './bars';

export type Daily = Bar & { date: string };
export type Series = { daily: Daily[]; intraday: Bar[]; name?: string };

export const hasAlpaca = () => !!(process.env.ALPACA_KEY_ID && process.env.ALPACA_SECRET_KEY);
/** Yahoo keeps 5m bars for 60 calendar days. */
export const YAHOO_INTRADAY_DAYS = 59;
export const ALPACA_START = '2016-01-04';

// In-memory cache per serverless instance. Stores promises so concurrent callers share one fetch.
const cache = new Map<string, Promise<unknown>>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = fn();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > 400) cache.delete(cache.keys().next().value!); // drop oldest
  }
  return p;
}

// Alpaca free plan: 200 requests/minute. Sliding-window limiter.
const calls: number[] = [];
async function alpacaSlot() {
  for (;;) {
    const now = Date.now();
    while (calls.length && now - calls[0] > 60_000) calls.shift();
    if (calls.length < 190) return void calls.push(now);
    await new Promise((r) => setTimeout(r, 60_000 - (now - calls[0]) + 50));
  }
}

async function alpacaBars(symbol: string, timeframe: '5Min' | '1Day', start: string, end: string): Promise<Bar[]> {
  const out: Bar[] = [];
  let token = '';
  do {
    await alpacaSlot();
    const q = new URLSearchParams({ timeframe, start, end, feed: 'sip', adjustment: 'split', limit: '10000' });
    if (token) q.set('page_token', token);
    const r = await fetch(`https://data.alpaca.markets/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`, {
      headers: { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID!, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY! },
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`alpaca ${r.status} ${await r.text()}`);
    const j = await r.json();
    for (const b of j.bars ?? []) out.push({ t: Date.parse(b.t) / 1000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    token = j.next_page_token ?? '';
  } while (token);
  return out;
}

async function yahoo(symbol: string, interval: '5m' | '1d', p1: number, p2: number) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&period1=${p1}&period2=${p2}&includePrePost=true`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store' });
  if (!r.ok) throw new Error(`yahoo ${r.status} ${symbol}`);
  const res = (await r.json()).chart?.result?.[0];
  const ts: number[] = res?.timestamp ?? [];
  const q = res?.indicators?.quote?.[0] ?? {};
  const bars: Bar[] = [];
  for (let i = 0; i < ts.length; i++) {
    // Yahoo appends a live "now" bar and pads gaps with nulls; drop both.
    if (ts[i] < p1 || ts[i] >= p2 || q.open[i] == null || q.close[i] == null) continue;
    bars.push({ t: ts[i], o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] ?? 0 });
  }
  return { bars, name: (res?.meta?.longName ?? res?.meta?.shortName) as string | undefined };
}

const day = 86400;
const hourNow = () => Math.floor(Date.now() / 1000 / 3600) * 3600; // round so cache keys repeat

const withDate = (bars: Bar[], m: Market): Daily[] => bars.map((b) => ({ ...b, date: localParts(b.t, TZ[m]).date }));

/**
 * All data for a symbol around a target date.
 * Daily: TradingView ~4 years (Yahoo 2 years as fallback). 5m: TradingView for TH (~4 months), Yahoo 59 days for US (one cached fetch each per symbol).
 * Alpaca: daily from ~15 months before `around` to 2 weeks after, and 5m for the given range.
 */
export function yahooSeries(market: Market, symbol: string): Promise<Series> {
  const ysym = market === 'TH' ? `${symbol}.BK` : symbol.replace('.', '-');
  const now = hourNow();
  return cached(`y:${ysym}:${now}`, async () => {
    const yahoo5m = () => yahoo(ysym, '5m', now - YAHOO_INTRADAY_DAYS * day, now).then((x) => x.bars);
    // Thai 5m: TradingView keeps ~4 months vs Yahoo's 60 days, so Day 0 can go further back.
    const yahooDaily = () => yahoo(ysym, '1d', now - 730 * day, now - day / 2).then((x) => x.bars);
    // Daily: TradingView gives ~4 years in one call (enough for 180 visible bars + SMA200); Yahoo as fallback.
    const [d, intraday] = await Promise.all([
      tradingView(market === 'TH' ? `SET:${symbol}` : symbol, '1D', 1000)
        .then((b) => b.filter((x) => x.t < now - day / 2)) // exclude a partial "today"
        .catch((e) => (console.warn('tv daily:', e.message), yahooDaily())),
      market === 'TH' ? tradingView(`SET:${symbol}`, '5').catch((e) => (console.warn('tv:', e.message), yahoo5m())) : yahoo5m(),
    ]);
    return { daily: withDate(d, market), intraday: intraday.filter((b) => b.t < now - 1800) };
  });
}

/**
 * Bars from TradingView's public chart websocket (no login; unofficial, the same feed its site uses).
 * shortcut: unofficial protocol, may break without notice; callers fall back to Yahoo.
 */
export function tradingView(symbol: string, resolution: string, count = 20000): Promise<Bar[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('wss://data.tradingview.com/socket.io/websocket', { headers: { Origin: 'https://www.tradingview.com' } } as never);
    const timer = setTimeout(() => { ws.close(); reject(new Error(`tradingview timeout ${symbol}`)); }, 15000);
    const send = (m: string, p: unknown[]) => { const s = JSON.stringify({ m, p }); ws.send(`~m~${s.length}~m~${s}`); };
    const done = (f: () => void) => { clearTimeout(timer); ws.close(); f(); };
    ws.onopen = () => {
      send('set_auth_token', ['unauthorized_user_token']);
      send('chart_create_session', ['cs_1', '']);
      send('resolve_symbol', ['cs_1', 's1', `=${JSON.stringify({ symbol, adjustment: 'splits', session: 'regular' })}`]);
      send('create_series', ['cs_1', 'sds_1', 's1', 's1', resolution, count, '']);
    };
    ws.onerror = () => done(() => reject(new Error(`tradingview socket error ${symbol}`)));
    ws.onmessage = (e) => {
      const raw = String(e.data);
      for (const frame of raw.split(/~m~\d+~m~/).filter(Boolean)) {
        if (frame.startsWith('~h~')) { ws.send(`~m~${frame.length}~m~${frame}`); continue; }
        let msg: { m?: string; p?: [string, Record<string, { s?: { v: number[] }[] }>] };
        try { msg = JSON.parse(frame); } catch { continue; }
        if (msg.m === 'symbol_error' || msg.m === 'series_error' || msg.m === 'critical_error')
          return done(() => reject(new Error(`tradingview ${msg.m} ${symbol}`)));
        const s = msg.m === 'timescale_update' ? msg.p?.[1]?.sds_1?.s : undefined;
        if (s) return done(() => resolve(s.map(({ v: [t, o, h, l, c, vol] }) => ({ t, o, h, l, c, v: vol ?? 0 }))));
      }
    };
  });
}

export function alpacaDaily(symbol: string, around: string, ahead = 20): Promise<Daily[]> {
  const t = Date.parse(around) / 1000;
  const start = new Date((t - 650 * day) * 1000).toISOString().slice(0, 10);
  const end = new Date((t + ahead * day) * 1000).toISOString().slice(0, 10);
  return cached(`ad:${symbol}:${around}:${ahead}`, async () => withDate(await alpacaBars(symbol, '1Day', start, end), 'US'));
}

export function alpacaIntraday(symbol: string, fromDate: string, toDate: string): Promise<Bar[]> {
  // 08:00Z is before 04:00 ET; next day 02:00Z is after 20:00 ET (EDT and EST).
  const end = new Date(Date.parse(toDate) + day * 1000 + 2 * 3600_000).toISOString();
  return cached(`ai:${symbol}:${fromDate}:${toDate}`, () => alpacaBars(symbol, '5Min', `${fromDate}T08:00:00Z`, end));
}
