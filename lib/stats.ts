export type Result = { ret: number; r: number | null };

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);

export function winRate(rs: Result[]): number | null {
  return rs.length ? rs.filter((x) => x.ret > 0).length / rs.length : null;
}
export const avgWinPct = (rs: Result[]) => mean(rs.filter((x) => x.ret > 0).map((x) => x.ret));
export const avgLossPct = (rs: Result[]) => mean(rs.filter((x) => x.ret <= 0).map((x) => x.ret));

/** Average winning R / |average losing R|. Trades with blank R are ignored. */
export function avgRR(rs: Result[]): number | null {
  const w = mean(rs.filter((x) => x.r !== null && x.ret > 0).map((x) => x.r!));
  const l = mean(rs.filter((x) => x.r !== null && x.ret <= 0).map((x) => x.r!));
  return w === null || l === null || l === 0 ? null : w / Math.abs(l);
}

/** Cumulative R (blank R counts as 0) and cumulative % (simple sum of returns). */
export function equity(rs: Result[]): { r: number; pct: number }[] {
  let r = 0, pct = 0;
  return rs.map((x) => ({ r: (r += x.r ?? 0), pct: (pct += x.ret) }));
}

/** Largest peak-to-trough drop of a cumulative curve, starting from 0. Returned as a positive number. */
export function maxDrawdown(curve: number[]): number {
  let peak = 0, dd = 0;
  for (const v of curve) {
    peak = Math.max(peak, v);
    dd = Math.max(dd, peak - v);
  }
  return dd;
}
