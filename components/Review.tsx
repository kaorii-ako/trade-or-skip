'use client';
import { useEffect, useState } from 'react';
import PriceChart, { C, Candle, Level, Line } from './PriceChart';
import { Rec } from '@/lib/history';
import { num, pct, right, sum } from './Stats';

type After = { candles: Candle[]; sma: Record<string, Line>; day0: number; after: number };

const signed = (x: number | null, f: (x: number) => string) => (x == null ? '—' : `${x > 0 ? '+' : ''}${f(x)}`);

export default function Review({ recs, onClose }: { recs: Rec[]; onClose: () => void }) {
  const [after, setAfter] = useState<Record<string, After | 'error'>>({});
  const [open, setOpen] = useState<string | null>(recs[0]?.id ?? null);

  // Fetch "what happened next" for every chart in the session (old records without a token are skipped).
  useEffect(() => {
    let live = true;
    for (const x of recs) {
      if (!x.token) continue;
      fetch('/api/after', { method: 'POST', body: JSON.stringify({ token: x.token }) })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((j: After) => live && setAfter((a) => ({ ...a, [x.id]: j })))
        .catch(() => live && setAfter((a) => ({ ...a, [x.id]: 'error' })));
    }
    return () => { live = false; };
  }, [recs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const taken = recs.filter((x) => x.decision !== 'skip');
  const skipped = recs.filter((x) => x.decision === 'skip');
  const ok = right(taken);
  const totalR = sum(taken.map((x) => x.r ?? 0));
  const move = (x: Rec) => {
    const a = after[x.id];
    if (!a || a === 'error' || !a.after) return null;
    return a.candles[a.candles.length - 1].close / x.close - 1;
  };
  const sel = recs.find((x) => x.id === open);
  const selAfter = sel ? after[sel.id] : undefined;
  const levels: Level[] = sel && sel.decision !== 'skip'
    ? [{ price: sel.entry, color: C.blue, title: 'Entry' }, { price: sel.exit, color: '#d1d4dc', title: 'Exit' }]
    : [];

  return (
    <div className="review" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <header className="review-head">
        <h2 id="review-title">Session review</h2>
        <p className="review-sum">
          {recs.length} charts · {taken.length} taken ·{' '}
          {taken.length ? <><span className="pos">{ok} right</span> / <span className="neg">{taken.length - ok} wrong</span> ({pct(ok / taken.length)}) · {signed(totalR, (v) => num(v))} R · </> : null}
          {skipped.length} skipped
        </p>
        <button className="btn primary" onClick={onClose}>New session <kbd>Esc</kbd></button>
      </header>

      <div className="review-body">
        <div className="review-table">
          <table>
            <thead>
              <tr><th>#</th><th>Stock</th><th>Day 0</th><th>Call</th><th>Result</th><th>R</th><th>Day 0 %</th><th>Next 40d</th></tr>
            </thead>
            <tbody>
              {recs.map((x, i) => {
                const m = move(x);
                const res = x.decision === 'skip' ? null : (x.ret ?? 0) > 0;
                return (
                  <tr key={x.id} aria-selected={open === x.id} tabIndex={0}
                    onClick={() => setOpen(x.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(x.id)}>
                    <td>{i + 1}</td>
                    <td><strong>{x.symbol}</strong> <span className="muted">{x.market === 'TH' ? 'SET' : 'US'}</span></td>
                    <td>{x.date}</td>
                    <td className={x.decision === 'long' ? 'pos' : x.decision === 'short' ? 'neg' : 'muted'}>{x.decision}</td>
                    <td>{res == null ? <span className="muted">—</span> : <span className={`badge ${res ? 'win' : 'loss'}`}>{res ? 'Right' : 'Wrong'}</span>}</td>
                    <td>{x.decision === 'skip' ? '—' : signed(x.r, (v) => v.toFixed(2))}</td>
                    <td className={x.close >= x.open ? 'pos' : 'neg'}>{signed(x.close / x.open - 1, (v) => `${(v * 100).toFixed(2)}%`)}</td>
                    <td className={m == null ? 'muted' : m >= 0 ? 'pos' : 'neg'}>
                      {!x.token ? '—' : !after[x.id] ? '…' : after[x.id] === 'error' ? 'n/a' : signed(m, (v) => `${(v * 100).toFixed(1)}%`)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="review-chart">
          {!sel ? null : !sel.token ? (
            <p className="empty">No chart saved for this one (it was played before reviews existed).</p>
          ) : !selAfter ? (
            <p className="empty">Loading what happened next…</p>
          ) : selAfter === 'error' ? (
            <p className="empty">Couldn’t load the chart after Day 0.</p>
          ) : (
            <>
              <p className="review-caption">
                <strong>{sel.symbol}</strong> {sel.name} · Day 0 = {sel.date}
                {selAfter.after < 40 && ` · only ${selAfter.after} sessions after Day 0 exist so far`}
              </p>
              <PriceChart
                title="Daily · Day 0 and after"
                candles={selAfter.candles}
                smas={selAfter.sma}
                levels={levels}
                markers={[{ time: selAfter.day0, position: 'aboveBar', color: C.blue, shape: 'arrowDown', text: `Day 0 · ${sel.decision}` }]}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
