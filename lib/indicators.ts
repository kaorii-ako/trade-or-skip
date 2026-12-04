/** Simple moving average; null until `n` values are available. */
export function sma(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

/**
 * Relative volume per bar: volume / average volume of the same time-of-day slot over the
 * previous `lookback` sessions that have that slot. null if no history or the average is 0.
 */
export function relVol(bars: { date: string; min: number; v: number }[], lookback = 20): (number | null)[] {
  const hist = new Map<number, number[]>(); // slot -> volumes from earlier sessions, oldest first
  const out: (number | null)[] = [];
  let i = 0;
  while (i < bars.length) {
    const date = bars[i].date;
    const day: typeof bars = [];
    while (i < bars.length && bars[i].date === date) day.push(bars[i++]);
    for (const b of day) {
      const h = hist.get(b.min)?.slice(-lookback) ?? [];
      const avg = h.length ? h.reduce((a, x) => a + x, 0) / h.length : 0;
      out.push(avg > 0 ? b.v / avg : null);
    }
    for (const b of day) (hist.get(b.min) ?? hist.set(b.min, []).get(b.min)!).push(b.v);
  }
  return out;
}
