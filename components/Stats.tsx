'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ColorType, IChartApi, LineSeries, UTCTimestamp, createChart } from 'lightweight-charts';
import { Rec, toCSV } from '@/lib/history';
import { avgLossPct, avgRR, avgWinPct, equity, maxDrawdown, winRate } from '@/lib/stats';
import { C } from './PriceChart';

export const pct = (x: number | null) => (x == null ? '—' : `${(x * 100).toFixed(2)}%`);
export const num = (x: number | null, d = 2) => (x == null ? '—' : x.toFixed(d));
export const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
// Skips aren't scored: a call is right when that side made money on Day 0.
export const right = (a: Rec[]) => a.filter((x) => x.ret != null && x.ret > 0).length;
export const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

function Equity({ r, p }: { r: number[]; p: number[] }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  useEffect(() => {
    const c = createChart(el.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: C.muted, fontSize: 10, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.border },
      leftPriceScale: { visible: true, borderColor: C.border },
      timeScale: { visible: false },
      handleScroll: false, handleScale: false,
    });
    chart.current = c;
    return () => { c.remove(); chart.current = null; };
  }, []);
  useEffect(() => {
    const c = chart.current!;
    // Trade number as the x axis; time values only need to be increasing.
    const R = c.addSeries(LineSeries, { color: C.blue, lineWidth: 2, priceScaleId: 'right', title: 'R', priceLineVisible: false });
    const P = c.addSeries(LineSeries, {
      color: '#f0b90b', lineWidth: 1, priceScaleId: 'left', title: '%', priceLineVisible: false,
      priceFormat: { type: 'custom', formatter: (x: number) => `${(x * 100).toFixed(1)}%` },
    });
    R.setData([0, ...r].map((v, i) => ({ time: (i + 1) as UTCTimestamp, value: v })));
    P.setData([0, ...p].map((v, i) => ({ time: (i + 1) as UTCTimestamp, value: v })));
    c.timeScale().fitContent();
    return () => { if (chart.current === c) { c.removeSeries(R); c.removeSeries(P); } };
  }, [r, p]);
  return <div ref={el} className="equity" />;
}

export default function Stats({ recs, onClear }: { recs: Rec[]; onClear: () => void }) {
  const [side, setSide] = useState<'all' | 'long' | 'short'>('all');
  const [mkt, setMkt] = useState<'all' | 'US' | 'TH'>('all');
  const [mode, setMode] = useState<'all' | 'V1' | 'V2'>('all');
  const [confirm, setConfirm] = useState(false);

  const inMkt = recs.filter((x) => (mkt === 'all' || x.market === mkt) && (mode === 'all' || (x.mode ?? 'V1') === mode));
  const taken = inMkt.filter((x) => x.decision !== 'skip' && (side === 'all' || x.decision === side));
  const skipped = inMkt.filter((x) => x.decision === 'skip');
  const rs = taken.map((x) => ({ ret: x.ret!, r: x.r }));

  const curve = useMemo(() => equity(rs), [recs, side, mkt, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const cumR = useMemo(() => curve.map((x) => x.r), [curve]);
  const cumP = useMemo(() => curve.map((x) => x.pct), [curve]);

  function exportCSV() {
    const url = URL.createObjectURL(new Blob([toCSV(recs)], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `trade-or-skip-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }

  const skipLongR = skipped.map((x) => x.longR).filter((x): x is number => x != null);
  const skipShortR = skipped.map((x) => x.shortR).filter((x): x is number => x != null);

  return (
    <aside className="stats" aria-label="Stats">
      <div className="stats-filters">
        <Seg label="Side" value={side} onChange={setSide} options={[['all', 'All'], ['long', 'Long'], ['short', 'Short']]} />
        <Seg label="Market" value={mkt} onChange={setMkt} options={[['all', 'All'], ['US', 'US'], ['TH', 'Thai']]} />
        <Seg label="Mode" value={mode} onChange={setMode} options={[['all', 'All'], ['V1', 'V1'], ['V2', 'V2']]} />
      </div>

      {taken.length === 0 ? (
        <p className="empty">No trades yet{recs.length ? ' for this filter' : ''}. Take a long or short and the numbers show up here.</p>
      ) : (
        <>
          <dl className="kv">
            <dt>Trades</dt><dd>{taken.length}</dd>
            <dt>Win rate</dt><dd>{pct(winRate(rs))}</dd>
            <dt>Right / wrong</dt><dd><span className="pos">{right(taken)}</span> / <span className="neg">{taken.length - right(taken)}</span></dd>
            {side === 'all' && (['long', 'short'] as const).map((d) => {
              const t = taken.filter((x) => x.decision === d);
              return [<dt key={d}>{d === 'long' ? 'Long' : 'Short'} calls right</dt>,
                <dd key={d + 'v'}>{t.length ? `${right(t)} of ${t.length} (${pct(right(t) / t.length)})` : '—'}</dd>];
            })}
            <dt>Avg win</dt><dd className="pos">{pct(avgWinPct(rs))}</dd>
            <dt>Avg loss</dt><dd className="neg">{pct(avgLossPct(rs))}</dd>
            <dt>Avg R:R</dt><dd>{num(avgRR(rs))}</dd>
            <dt>Total R</dt><dd>{num(cumR[cumR.length - 1] ?? 0)}</dd>
            <dt>Total %</dt><dd>{pct(cumP[cumP.length - 1] ?? 0)}</dd>
            <dt>Max drawdown</dt><dd className="neg">{num(-maxDrawdown(cumR))} R</dd>
          </dl>
          <Equity r={cumR} p={cumP} />
          <p className="legend-note"><i style={{ background: C.blue }} />Cumulative R <i style={{ background: '#f0b90b' }} />Cumulative %</p>
        </>
      )}

      <p className="skipped">
        {skipped.length
          ? <>Skipped {skipped.length}: long would have made {num(sum(skipLongR))} R (avg {pct(mean(skipped.map((x) => x.longRet)))}), short {num(sum(skipShortR))} R (avg {pct(mean(skipped.map((x) => x.shortRet)))}).</>
          : 'No skipped charts yet.'}
      </p>

      <div className="stats-actions">
        <button className="btn" onClick={exportCSV} disabled={!recs.length}>Export CSV</button>
        {confirm ? (
          <span className="confirm">
            Delete {recs.length} decisions?
            <button className="btn danger" onClick={() => { onClear(); setConfirm(false); }}>Delete</button>
            <button className="btn" onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        ) : (
          <button className="btn" onClick={() => setConfirm(true)} disabled={!recs.length}>Clear history</button>
        )}
      </div>
    </aside>
  );
}
