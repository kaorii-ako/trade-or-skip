export type Side = 'long' | 'short';
export type Outcome = { ret: number; r: number | null };

/** Return % (as a fraction) and R multiple. Stop only defines risk; it is never "hit". */
export function outcome(side: Side, entry: number, exit: number, stop: number): Outcome {
  const sign = side === 'long' ? 1 : -1;
  const risk = Math.abs(entry - stop);
  return { ret: (sign * (exit - entry)) / entry, r: risk === 0 ? null : (sign * (exit - entry)) / risk };
}

/** V1: entry = Day 0 regular open, exit = regular close, stop = Day 0 low (long) / high (short). */
export function v1Outcomes(day0: { o: number; h: number; l: number; c: number }) {
  return {
    long: outcome('long', day0.o, day0.c, day0.l),
    short: outcome('short', day0.o, day0.c, day0.h),
  };
}

type OHLC = { o: number; h: number; l: number; c: number };

/** V2: entry = close of the 2nd regular 10m bar, stop = low/high of the first 2 bars, exit = regular close. */
export function v2Outcomes(b1: OHLC, b2: OHLC, close: number) {
  return {
    long: outcome('long', b2.c, close, Math.min(b1.l, b2.l)),
    short: outcome('short', b2.c, close, Math.max(b1.h, b2.h)),
  };
}
