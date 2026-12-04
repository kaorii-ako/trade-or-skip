export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }; // t = unix seconds UTC
export type Market = 'US' | 'TH';
export type Session = 'pre' | 'reg' | 'post' | 'closed';

export const TZ: Record<Market, string> = { US: 'America/New_York', TH: 'Asia/Bangkok' };

const fmts: Record<string, Intl.DateTimeFormat> = {};
/** Local exchange date ('YYYY-MM-DD') and minute of day for a UTC timestamp. */
export function localParts(t: number, tz: string): { date: string; min: number } {
  const f = (fmts[tz] ??= new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }));
  const p = Object.fromEntries(f.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}

/** Session of a bar by its start minute (exchange local time). */
export function sessionOf(market: Market, min: number): Session {
  if (market === 'US') {
    if (min >= 240 && min < 570) return 'pre';
    if (min >= 570 && min < 960) return 'reg';
    if (min >= 960 && min < 1200) return 'post';
    return 'closed';
  }
  // SET: 10:00–12:30 and 14:30–16:40 (incl. closing auction). Lunch and everything else is closed.
  if ((min >= 600 && min < 750) || (min >= 870 && min < 1000)) return 'reg';
  return 'closed';
}

export type IBar = Bar & { date: string; min: number; session: Session };

/** Aggregate 1m/5m bars into 10-minute bars aligned to :00/:10/…, dropping closed-session bars. */
export function to10m(bars: Bar[], market: Market): IBar[] {
  const out: IBar[] = [];
  for (const b of bars) {
    const { date, min } = localParts(b.t, TZ[market]);
    const session = sessionOf(market, min);
    if (session === 'closed') continue;
    const slot = min - (min % 10);
    const last = out[out.length - 1];
    if (last && last.date === date && last.min === slot) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else {
      out.push({ t: b.t - (min - slot) * 60, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, date, min: slot, session: sessionOf(market, slot) });
    }
  }
  return out;
}

/** Group bars by local date, keeping order. */
export function byDate<T extends { date: string }>(bars: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const b of bars) (m.get(b.date) ?? m.set(b.date, []).get(b.date)!).push(b);
  return m;
}
