import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Bar, IBar, Market, TZ, byDate, localParts, to10m } from './bars';
import { relVol, sma } from './indicators';
import { v1Outcomes, v2Outcomes } from './trade';
import { ALPACA_START, Daily, alpacaDaily, alpacaIntraday, hasAlpaca, yahooSeries } from './data';
import sp500 from '@/data/sp500.json';
import thTop100 from '@/data/th-top100.json';
import earnings from '@/data/earnings-us.json';

export type MarketChoice = 'US' | 'TH' | 'BOTH';
export type Mode = 1 | 2;
export type Settings = { market: MarketChoice; earnings: boolean; mode: Mode };
type Pick = { m: Market; s: string; d: string; v?: Mode };

const PERIODS = [10, 20, 50, 200] as const;
const VISIBLE_DAILY = 180; // trading days shown before Day 0
const VISIBLE_SESSIONS = 3;
const REG_SLOTS: Record<Market, number> = { US: 39, TH: 28 };
const OPEN_MIN: Record<Market, number> = { US: 570, TH: 600 };
const MIN_ADV = 1_000_000; // US: shares/day
const MIN_TH_VALUE = [1_000_000, 500_000]; // TH: THB/day; drop to 500k if 1M keeps failing
const EARNINGS = earnings as Record<string, string[]>;

// ---------- token: the pick travels to the browser encrypted, so ticker/date stay hidden ----------
const key = () =>
  createHash('sha256').update(process.env.TOKEN_SECRET || process.env.ALPACA_SECRET_KEY || 'dev-only-secret').digest();

function seal(p: Pick): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(p)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

export function unseal(token: string): Pick {
  const raw = Buffer.from(token, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString());
}

// ---------- loading ----------
// officialClose: the daily close is the official closing auction (Yahoo US). Yahoo's SET daily open is often just the
// previous close and Alpaca daily bars may include extended hours, so open/high/low always come from 10m regular bars.
type Loaded = { daily: Daily[]; bars: IBar[]; name?: string; officialClose: boolean };

async function load(p: Pick): Promise<Loaded> {
  if (p.m === 'US' && hasAlpaca()) {
    const daily = await alpacaDaily(p.s, p.d);
    const i0 = daily.findIndex((b) => b.date === p.d);
    if (i0 < 23) throw new Error('not enough daily history');
    // 23 sessions before Day 0: 20 for relative volume + 3 visible.
    const raw = await alpacaIntraday(p.s, daily[i0 - 23].date, p.d);
    return { daily, bars: to10m(raw, 'US'), officialClose: false };
  }
  const s = await yahooSeries(p.m, p.s);
  return { daily: s.daily, bars: to10m(s.intraday, p.m), name: s.name, officialClose: p.m === 'US' };
}

const random = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const nameOf = (m: Market, s: string, fallback?: string) =>
  (m === 'US' ? sp500 : thTop100).find((x) => x.symbol === s)?.name ?? fallback ?? s;

/** Why a (symbol, Day 0) can't be used, or null if it's good. */
function reject(m: Market, L: Loaded, d: string, minThValue = MIN_TH_VALUE[0]): string | null {
  const i0 = L.daily.findIndex((b) => b.date === d);
  if (i0 < 200 + VISIBLE_DAILY - 1) return 'daily history too short for SMA200';
  // 20-day average as of Day -1: shares for US, traded value (shares × close) in THB for Thai.
  const adv = L.daily.slice(i0 - 20, i0).reduce((a, b) => a + b.v * (m === 'TH' ? b.c : 1), 0) / 20;
  if (!(adv >= (m === 'TH' ? minThValue : MIN_ADV))) return 'volume filter';
  const sessions = [...byDate(L.bars).keys()];
  const k = sessions.indexOf(d);
  if (k < VISIBLE_SESSIONS) return 'no intraday before Day 0';
  const want = L.daily.slice(i0 - VISIBLE_SESSIONS, i0 + 1).map((b) => b.date);
  if (want.join() !== sessions.slice(k - VISIBLE_SESSIONS, k + 1).join()) return 'intraday sessions missing';
  const days = byDate(L.bars);
  for (const date of want) {
    const reg = days.get(date)!.filter((b) => b.session === 'reg');
    if (reg.length < REG_SLOTS[m] * 0.8) return `thin session ${date}`; // halts / missing data
  }
  const day0Reg = days.get(d)!.filter((b) => b.session === 'reg');
  if (m === 'US' && day0Reg[day0Reg.length - 1].min < 950) return 'half day';
  // V2 needs the first two 10m bars of the session.
  if (day0Reg[0].min !== OPEN_MIN[m] || day0Reg[1].min !== OPEN_MIN[m] + 10) return 'missing opening bars';
  const firstVisible = L.bars.findIndex((b) => b.date === want[0]);
  if (firstVisible < 199) return 'not enough 10m bars to warm SMA200';
  return null;
}

/** Day 0 for an earnings filing: first session opening after the filing time. */
function earningsDay0(daily: Daily[], iso: string): string | undefined {
  const { date, min } = localParts(Date.parse(iso) / 1000, TZ.US);
  return daily.find((b) => b.date > date || (b.date === date && min < 570))?.date;
}

async function tryOnce(m: Market, earningsOnly: boolean, minThValue: number): Promise<Pick | null> {
  const alpaca = m === 'US' && hasAlpaca();
  const pool = m === 'US' ? sp500.map((x) => x.symbol) : thTop100.map((x) => x.symbol);

  if (alpaca) {
    let s: string, d: string;
    const lo = Date.parse(ALPACA_START) + 620 * 864e5; // leave room for 400 trading days of history
    const hi = Date.now() - 864e5;
    if (earningsOnly) {
      const all = Object.entries(EARNINGS).flatMap(([sym, ts]) =>
        ts.filter((t) => Date.parse(t) > lo && Date.parse(t) < hi).map((t) => [sym, t] as const));
      const [sym, t] = random(all);
      s = sym;
      const daily = await alpacaDaily(s, t.slice(0, 10));
      const d0 = earningsDay0(daily, t);
      if (!d0) return null;
      d = d0;
    } else {
      s = random(pool);
      const target = new Date(lo + Math.random() * (hi - lo)).toISOString().slice(0, 10);
      const daily = await alpacaDaily(s, target);
      const d0 = daily.find((b) => b.date >= target)?.date;
      if (!d0) return null;
      d = d0;
    }
    // Re-key the daily fetch on Day 0 itself so the reveal hits the same cache entry.
    const L = await load({ m, s, d });
    return reject(m, L, d) ? null : { m, s, d };
  }

  // Yahoo (+ TradingView 5m for Thai): one fetch per symbol gives every usable recent Day 0.
  let s: string;
  let only: Set<string> | null = null;
  if (earningsOnly) {
    const cutoff = Date.now() - 58 * 864e5;
    const all = Object.entries(EARNINGS).flatMap(([sym, ts]) =>
      ts.filter((t) => Date.parse(t) > cutoff).map((t) => [sym, t] as const));
    if (!all.length) return null;
    const [sym, t] = random(all);
    s = sym;
    const L = await load({ m, s, d: '' });
    const d0 = earningsDay0(L.daily, t);
    if (!d0) return null;
    only = new Set([d0]);
  } else s = random(pool);

  const L = await load({ m, s, d: '' });
  const candidates = [...byDate(L.bars).keys()].filter((d) => !only || only.has(d));
  for (const d of candidates.sort(() => Math.random() - 0.5)) if (!reject(m, L, d, minThValue)) return { m, s, d };
  return null;
}

export async function newChallenge(st: Settings) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const m: Market = st.market === 'BOTH' ? random(['US', 'TH'] as const) : st.market;
    try {
      const p = await tryOnce(m, st.earnings && m === 'US', MIN_TH_VALUE[attempt < 15 ? 0 : 1]);
      if (p) {
        const pick = { ...p, v: st.mode };
        return { token: seal(pick), market: m, ...(await build(pick, false)) };
      }
    } catch (e) {
      console.warn('reroll:', (e as Error).message);
    }
  }
  throw new Error('Could not find a usable chart after 25 tries');
}

// ---------- payload ----------
// Real timestamps never reach the browser before the decision. Bars are re-timed to a fake
// calendar: day offset from Day 0 plus local minute-of-day, so the chart can label "Day -2 10:30".
const BASE = 1_000_000_000;
const fake = (rel: number, min = 0) => BASE + rel * 86400 + min * 60;

type Line = { time: number; value: number }[];
const line = (times: number[], vals: (number | null)[]): Line =>
  times.flatMap((time, i) => (vals[i] == null ? [] : [{ time, value: vals[i]! }]));

export async function build(p: Pick, reveal: boolean) {
  const L = await load(p);
  const i0 = L.daily.findIndex((b) => b.date === p.d);
  const lastDaily = reveal ? i0 : i0 - 1;

  // Daily chart
  const dHist = L.daily.slice(0, lastDaily + 1);
  const closes = dHist.map((b) => b.c);
  const from = lastDaily - VISIBLE_DAILY + 1 - (reveal ? 1 : 0);
  const dVis = dHist.slice(from);
  const dTimes = dVis.map((_, j) => fake(from + j - i0));
  const dSma = Object.fromEntries(PERIODS.map((n) => [n, line(dTimes, sma(closes, n).slice(from))]));
  const prevSma = Object.fromEntries(PERIODS.map((n) => [n, sma(closes.slice(0, i0), n)[i0 - 1]]));

  // 10-minute chart: Day -3..Day -1, plus Day 0 on reveal. Everything is computed on bars up to
  // the last bar we're allowed to show, so nothing from Day 0 can sneak into indicators.
  const sessions = L.daily.slice(i0 - VISIBLE_SESSIONS, i0 + 1).map((b) => b.date);
  const relDay = new Map(sessions.map((d, j) => [d, j - VISIBLE_SESSIONS]));
  const mode: Mode = p.v === 2 ? 2 : 1;
  const day0Start = L.bars.findIndex((b) => b.date === p.d);
  const reg = L.bars.filter((b) => b.date === p.d && b.session === 'reg');
  // Before the decision: V1 stops at the end of Day -1; V2 also shows Day 0 up to its 2nd regular bar.
  const end = reveal ? L.bars.findLastIndex((b) => b.date === p.d)
    : mode === 2 ? L.bars.indexOf(reg[1]) : day0Start - 1;
  const hist = L.bars.slice(0, end + 1);
  const start = hist.findIndex((b) => b.date === sessions[0]);
  const rv = relVol(hist);
  const iCloses = hist.map((b) => b.c);
  const iVis = hist.slice(start);
  const iTimes = iVis.map((b) => fake(relDay.get(b.date)!, b.min));
  const intraday = iVis.map((b, j) => ({
    time: iTimes[j], open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v,
    ext: b.session !== 'reg', rv: rv[start + j],
  }));
  const iSma = Object.fromEntries(PERIODS.map((n) => [n, line(iTimes, sma(iCloses, n).slice(start))]));

  const chart = {
    daily: dVis.map((b, j) => ({ time: dTimes[j], open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })),
    dailySma: dSma,
    levels: prevSma, // daily SMAs as of Day -1, drawn flat on the 10m chart
    intraday,
    intradaySma: iSma,
  };
  if (!reveal) return { chart };

  const day0 = {
    o: reg[0].o, c: L.officialClose ? L.daily[i0].c : reg[reg.length - 1].c,
    h: Math.max(...reg.map((b) => b.h)), l: Math.min(...reg.map((b) => b.l)),
  };
  const v2 = mode === 2;
  const entry = v2 ? reg[1].c : day0.o;
  return {
    chart,
    symbol: p.s,
    name: nameOf(p.m, p.s, L.name),
    date: p.d,
    market: p.m,
    day0,
    mode,
    entry,
    exit: day0.c,
    stops: v2 ? { long: Math.min(reg[0].l, reg[1].l), short: Math.max(reg[0].h, reg[1].h) } : { long: day0.l, short: day0.h },
    entryTime: fake(0, reg[v2 ? 1 : 0].min),
    exitTime: fake(0, reg[reg.length - 1].min),
    outcomes: v2 ? v2Outcomes(reg[0], reg[1], day0.c) : v1Outcomes(day0),
  };
}

const AFTER_DAYS = 40;

/** Review chart: daily bars from ~2 months before Day 0 to 40 sessions after (fewer if it's recent). */
export async function afterChart(p: Pick) {
  const daily = p.m === 'US' && hasAlpaca() ? await alpacaDaily(p.s, p.d, 65) : (await yahooSeries(p.m, p.s)).daily;
  const i0 = daily.findIndex((b) => b.date === p.d);
  if (i0 < 0) throw new Error('trade day not in data');
  const from = Math.max(0, i0 - 40);
  const vis = daily.slice(from, i0 + AFTER_DAYS + 1);
  const times = vis.map((_, j) => fake(from + j - i0));
  const closes = daily.slice(0, i0 + AFTER_DAYS + 1).map((b) => b.c);
  return {
    candles: vis.map((b, j) => ({ time: times[j], open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })),
    sma: Object.fromEntries(PERIODS.map((n) => [n, line(times, sma(closes, n).slice(from))])),
    day0: fake(0),
    after: vis.length - (i0 - from) - 1,
  };
}

export type AfterPayload = Awaited<ReturnType<typeof afterChart>>;
export type ChallengePayload = Awaited<ReturnType<typeof newChallenge>>;
export type RevealPayload = Extract<Awaited<ReturnType<typeof build>>, { symbol: string }>;
export type ChartData = ChallengePayload['chart'];
export type { Bar };
