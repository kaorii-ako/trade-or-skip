import { describe, expect, it } from 'vitest';
import { to10m, localParts } from '../lib/bars';
import { sma, relVol } from '../lib/indicators';
import { outcome, v1Outcomes, v2Outcomes } from '../lib/trade';
import { winRate, avgRR, avgWinPct, avgLossPct, equity, maxDrawdown } from '../lib/stats';

const et = (hhmm: string, date = '2024-03-05') => Date.parse(`${date}T${hhmm}:00-05:00`) / 1000;
const b = (t: number, o: number, h: number, l: number, c: number, v: number) => ({ t, o, h, l, c, v });

describe('to10m', () => {
  it('merges two 5m bars into one 10m bar with correct OHLCV', () => {
    const out = to10m([b(et('09:30'), 10, 12, 9, 11, 100), b(et('09:35'), 11, 13, 10, 12.5, 50)], 'US');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ t: et('09:30'), o: 10, h: 13, l: 9, c: 12.5, v: 150, min: 570, session: 'reg' });
  });
  it('splits on 10-minute boundaries and tags pre/reg/post', () => {
    const out = to10m([b(et('09:25'), 1, 1, 1, 1, 1), b(et('09:30'), 2, 2, 2, 2, 1), b(et('16:00'), 3, 3, 3, 3, 1)], 'US');
    expect(out.map((x) => x.session)).toEqual(['pre', 'reg', 'post']);
    expect(out[0].t).toBe(et('09:20'));
  });
  it('aggregates 1m bars and drops bars outside 04:00–20:00', () => {
    const ones = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => b(et('10:00') + i * 60, 5 + i, 6 + i, 4, 5 + i, 10));
    const out = to10m([b(et('03:55'), 1, 1, 1, 1, 1), ...ones, b(et('20:05'), 1, 1, 1, 1, 1)], 'US');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ o: 5, h: 15, l: 4, c: 14, v: 100 });
  });
  it('does not merge the same slot on different days', () => {
    const out = to10m([b(et('09:30'), 1, 1, 1, 1, 1), b(et('09:30', '2024-03-06'), 2, 2, 2, 2, 1)], 'US');
    expect(out).toHaveLength(2);
  });
  it('drops the SET lunch break', () => {
    const th = (hhmm: string) => Date.parse(`2026-11-04T${hhmm}:00+07:00`) / 1000;
    const out = to10m([b(th('12:25'), 1, 1, 1, 1, 1), b(th('13:00'), 1, 1, 1, 1, 1), b(th('14:30'), 1, 1, 1, 1, 1)], 'TH');
    expect(out.map((x) => x.min)).toEqual([740, 870]);
  });
  it('localParts handles DST', () => {
    expect(localParts(Date.parse('2024-07-01T13:30:00Z') / 1000, 'America/New_York')).toEqual({ date: '2024-07-01', min: 570 });
  });
});

describe('sma', () => {
  it('is null until n values, then the trailing mean', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  it('n=1 is identity', () => expect(sma([4, 7], 1)).toEqual([4, 7]));
});

describe('relVol', () => {
  it('compares to the same slot in prior sessions only', () => {
    const bars = [
      { date: 'a', min: 570, v: 100 }, { date: 'a', min: 580, v: 10 },
      { date: 'b', min: 570, v: 300 }, { date: 'b', min: 580, v: 10 },
      { date: 'c', min: 570, v: 400 },
    ];
    expect(relVol(bars)).toEqual([null, null, 3, 1, 2]);
  });
  it('uses only the last `lookback` sessions', () => {
    const bars = [100, 200, 300, 600].map((v, i) => ({ date: String(i), min: 0, v }));
    expect(relVol(bars, 2).at(-1)).toBe(600 / 250);
  });
});

describe('R multiple', () => {
  it('long', () => expect(outcome('long', 100, 104, 98)).toEqual({ ret: 0.04, r: 2 }));
  it('short flips the sign', () => expect(outcome('short', 100, 104, 106)).toEqual({ ret: -0.04, r: -4 / 6 }));
  it('zero risk leaves R blank', () => expect(outcome('long', 100, 100, 100).r).toBeNull());
  it('V1 uses Day 0 low/high as stops', () => {
    const o = v1Outcomes({ o: 100, h: 110, l: 95, c: 105 });
    expect(o.long).toEqual({ ret: 0.05, r: 1 });
    expect(o.short).toEqual({ ret: -0.05, r: -0.5 });
  });
});

describe('stats', () => {
  const rs = [{ ret: 0.02, r: 2 }, { ret: -0.01, r: -1 }, { ret: 0.04, r: 4 }, { ret: 0, r: 0 }];
  it('win rate counts return > 0 as a win', () => expect(winRate(rs)).toBe(0.5));
  it('empty win rate is null', () => expect(winRate([])).toBeNull());
  it('average win / loss %', () => {
    expect(avgWinPct(rs)).toBeCloseTo(0.03);
    expect(avgLossPct(rs)).toBeCloseTo(-0.005);
  });
  it('average R:R = avg win R / |avg loss R|', () => expect(avgRR(rs)).toBe(3 / 0.5));
  it('avg R:R ignores blank R and is null without losers', () => {
    expect(avgRR([{ ret: 0.1, r: null }, { ret: 0.1, r: 1 }])).toBeNull();
  });
  it('equity curve sums R (blank as 0) and %', () => {
    expect(equity([{ ret: 0.01, r: 1 }, { ret: 0.02, r: null }, { ret: -0.01, r: -2 }])).toEqual([
      { r: 1, pct: 0.01 }, { r: 1, pct: 0.03 }, { r: -1, pct: 0.019999999999999997 },
    ]);
  });
  it('max drawdown from running peak (starting at 0)', () => {
    expect(maxDrawdown([1, 3, 2, 4, 0, 1])).toBe(4);
    expect(maxDrawdown([-1, -3, 2])).toBe(3);
    expect(maxDrawdown([1, 2, 3])).toBe(0);
  });
});

describe('V2 outcomes', () => {
  it('enters at bar 2 close with stop at the 2-bar range', () => {
    const b1 = { o: 100, h: 103, l: 99, c: 102 };
    const b2 = { o: 102, h: 104, l: 101, c: 103 };
    const { long, short } = v2Outcomes(b1, b2, 107);
    expect(long.ret).toBeCloseTo(4 / 103);
    expect(long.r).toBeCloseTo(4 / 4); // risk 103 - 99
    expect(short.ret).toBeCloseTo(-4 / 103);
    expect(short.r).toBeCloseTo(-4 / 1); // risk 104 - 103
  });
  it('blank R when entry equals the stop', () => {
    const b = { o: 10, h: 10, l: 10, c: 10 };
    expect(v2Outcomes(b, b, 11).long.r).toBeNull();
  });
});
