'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PriceChart, { C, Candle, Level, Line, Marker, SMA_COLORS } from './PriceChart';
import Stats from './Stats';
import Review from './Review';
import { Decision, Rec, load, save } from '@/lib/history';

type MarketChoice = 'US' | 'TH' | 'BOTH';
type Chart = {
  daily: Candle[]; dailySma: Record<string, Line>; levels: Record<string, number>;
  intraday: Candle[]; intradaySma: Record<string, Line>;
};
type Challenge = { token: string; chart: Chart };
type Outcome = { ret: number; r: number | null };
type Reveal = {
  chart: Chart; symbol: string; name: string; date: string; market: 'US' | 'TH';
  day0: { o: number; h: number; l: number; c: number }; entryTime: number; exitTime: number;
  mode: 1 | 2; entry: number; exit: number; stops: { long: number; short: number };
  outcomes: { long: Outcome; short: Outcome };
};

const SETTINGS_KEY = 'tos.settings.v1';
const SESSION_KEY = 'tos.session.v1';
type Session = { id: string; len: 0 | 10 | 20 }; // len 0 = play until "End session"
const newSession = (len: Session['len']): Session => ({ id: crypto.randomUUID(), len });

async function fetchChallenge(market: MarketChoice, earnings: boolean, mode: 1 | 2): Promise<Challenge> {
  const r = await fetch('/api/challenge', { method: 'POST', body: JSON.stringify({ market, earnings, mode }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Could not load a chart');
  return j;
}

const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

export default function App({ alpaca }: { alpaca: boolean }) {
  const [market, setMarket] = useState<MarketChoice>('US');
  const [earnings, setEarnings] = useState(false);
  const [mode, setMode] = useState<1 | 2>(1);
  const [ready, setReady] = useState(false); // settings loaded from storage
  const [ch, setCh] = useState<Challenge | null>(null);
  const [rev, setRev] = useState<Reveal | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [showStats, setShowStats] = useState(false);
  const [showLevels, setShowLevels] = useState(true);
  const [showISma, setShowISma] = useState(true);
  const [rvColors, setRvColors] = useState(false);
  const [sess, setSess] = useState<Session | null>(null);
  const [reviewing, setReviewing] = useState<Rec[] | null>(null);
  const next = useRef<Promise<Challenge> | null>(null);

  useEffect(() => {
    setRecs(load());
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (['US', 'TH', 'BOTH'].includes(s.market)) setMarket(s.market);
      if (typeof s.earnings === 'boolean') setEarnings(s.earnings);
      if (typeof s.showStats === 'boolean') setShowStats(s.showStats);
      if (s.mode === 2) setMode(2);
    } catch {}
    let ss: Session | null = null;
    try { ss = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    setSess(ss?.id && [0, 10, 20].includes(ss.len) ? ss : newSession(0));
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ market, earnings, showStats, mode })); } catch {}
  }, [market, earnings, showStats, mode, ready]);
  useEffect(() => {
    if (sess) try { localStorage.setItem(SESSION_KEY, JSON.stringify(sess)); } catch {}
  }, [sess]);

  const sessRecs = useMemo(() => recs.filter((x) => sess && x.session === sess.id), [recs, sess]);
  const sessDone = !!sess?.len && sessRecs.length >= sess.len;
  const endSession = useCallback(() => { if (sessRecs.length) setReviewing(sessRecs); }, [sessRecs]);

  const earningsOn = earnings && market !== 'TH';

  const loadNext = useCallback(async () => {
    setBusy(true);
    setError(null);
    setRev(null);
    setDecision(null);
    try {
      const p = next.current ?? fetchChallenge(market, earningsOn, mode);
      next.current = null;
      setCh(await p);
    } catch (e) {
      setCh(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [market, earningsOn, mode]);

  // New settings → drop any prefetched chart and load a fresh one.
  useEffect(() => {
    if (!ready) return;
    next.current = null;
    loadNext();
  }, [ready, market, earningsOn, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = useCallback(async (d: Decision) => {
    if (!ch || decision || busy) return;
    setDecision(d);
    setBusy(true);
    try {
      const r = await fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ token: ch.token, decision: d }) });
      const j: Reveal & { error?: string } = await r.json();
      if (!r.ok) throw new Error(j.error || 'Reveal failed');
      setRev(j);
      const o = j.outcomes;
      const rec: Rec = {
        id: crypto.randomUUID(), at: new Date().toISOString(), mode: j.mode === 2 ? 'V2' : 'V1', decision: d, market: j.market,
        symbol: j.symbol, name: j.name, date: j.date, open: j.day0.o, high: j.day0.h, low: j.day0.l, close: j.day0.c,
        entry: j.entry, exit: j.exit, stopLong: j.stops.long, stopShort: j.stops.short,
        ret: d === 'skip' ? null : o[d].ret, r: d === 'skip' ? null : o[d].r,
        longRet: o.long.ret, longR: o.long.r, shortRet: o.short.ret, shortR: o.short.r,
        session: sess?.id, token: ch.token,
      };
      setRecs((prev) => { const n = [...prev, rec]; save(n); return n; });
      next.current = fetchChallenge(market, earningsOn, mode); // warm up the next chart while reading the result
      next.current.catch(() => {});
    } catch (e) {
      setDecision(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [ch, decision, busy, market, earningsOn, mode, sess]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (reviewing) return;
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if (!rev) {
        if (k === 'l') decide('long');
        else if (k === 's') decide('short');
        else if (k === 'k') decide('skip');
      } else if ((k === 'n' || k === 'enter') && !busy) {
        e.preventDefault();
        if (sessDone) endSession(); else loadNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rev, busy, decide, loadNext, reviewing, sessDone, endSession]);

  const closeReview = useCallback(() => {
    setReviewing(null);
    setSess((s) => newSession(s?.len ?? 0));
    if (rev) loadNext(); // the last decided chart belongs to the old session
  }, [rev, loadNext]);

  const chart = rev?.chart ?? ch?.chart;

  const levels = useMemo<Level[]>(() => {
    if (!chart) return [];
    const out: Level[] = showLevels
      ? Object.entries(chart.levels).filter(([, v]) => v != null).map(([n, v]) => ({ price: v, color: SMA_COLORS[n], title: `D${n}`, dashed: true }))
      : [];
    if (rev) {
      out.push({ price: rev.entry, color: C.blue, title: 'Entry' }, { price: rev.exit, color: '#d1d4dc', title: 'Exit' });
      if (decision !== 'short') out.push({ price: rev.stops.long, color: C.down, title: decision === 'skip' ? 'Stop L' : 'Stop' });
      if (decision !== 'long') out.push({ price: rev.stops.short, color: C.down, title: decision === 'skip' ? 'Stop S' : 'Stop' });
    }
    return out;
  }, [chart, showLevels, rev, decision]);

  const iMarkers = useMemo<Marker[]>(() => rev ? [
    { time: rev.entryTime, position: decision === 'short' ? 'aboveBar' : 'belowBar', color: C.blue, shape: decision === 'short' ? 'arrowDown' : 'arrowUp', text: 'Entry' },
    { time: rev.exitTime, position: 'aboveBar', color: '#d1d4dc', shape: 'circle', text: 'Exit' },
  ] : [], [rev, decision]);
  const dMarkers = useMemo<Marker[]>(() => rev ? [
    { time: rev.chart.daily[rev.chart.daily.length - 1].time, position: 'aboveBar', color: C.blue, shape: 'arrowDown', text: 'Day 0' },
  ] : [], [rev]);

  const yahooOnly = market === 'TH' || market === 'BOTH' || !alpaca;
  const result = rev && decision && decision !== 'skip' ? rev.outcomes[decision] : null;

  return (
    <div className={`app ${showStats ? 'with-stats' : ''}`}>
      <header className="bar">
        <h1>Trade or Skip</h1>
        <div className="seg" role="radiogroup" aria-label="Mode">
          {([1, 2] as const).map((v) => (
            <button key={v} role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
              title={v === 1 ? 'Decide before Day 0 opens' : 'Decide after the first 20 minutes of Day 0'}>V{v}</button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="Market">
          {(['US', 'TH', 'BOTH'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={market === m} onClick={() => setMarket(m)}>
              {m === 'TH' ? 'Thai' : m === 'BOTH' ? 'Both' : 'US'}
            </button>
          ))}
        </div>
        {market !== 'TH' && (
          <label className="switch">
            <input type="checkbox" checked={earnings} onChange={(e) => setEarnings(e.target.checked)} />
            <span>Earnings days only{market === 'BOTH' ? ' (US)' : ''}</span>
          </label>
        )}
        {yahooOnly && (
          <p className="note">
            {market === 'US' ? 'US' : market === 'TH' ? 'Thai' : 'Thai (and US without Alpaca keys)'} intraday data covers only the last ~60 days, so Day 0 is a recent session.
            {market !== 'TH' && !alpaca ? ' Yahoo has no extended-hours volume.' : ''}
          </p>
        )}
        <div className="session">
          <div className="seg" role="radiogroup" aria-label="Session length">
            {([0, 10, 20] as const).map((n) => (
              <button key={n} role="radio" aria-checked={sess?.len === n} onClick={() => setSess((s) => ({ id: s?.id ?? crypto.randomUUID(), len: n }))}
                title={n ? `Review opens after ${n} charts` : 'Play until you press End session'}>{n || '∞'}</button>
            ))}
          </div>
          <span>{sessRecs.length}{sess?.len ? `/${sess.len}` : ''}</span>
          <button className="btn" onClick={endSession} disabled={!sessRecs.length}>End session</button>
        </div>
        <button className="btn ghost" aria-pressed={showStats} onClick={() => setShowStats((s) => !s)}>
          Stats{recs.length ? ` · ${recs.filter((r) => r.decision !== 'skip').length}` : ''}
        </button>
      </header>

      <main className="charts" aria-busy={busy}>
        {chart ? (
          <>
            <PriceChart
              title="Daily"
              candles={chart.daily}
              smas={chart.dailySma}
              markers={dMarkers}
            />
            <PriceChart
              title="10 min"
              intraday
              candles={chart.intraday}
              smas={chart.intradaySma}
              smaVisible={showISma}
              levels={levels}
              markers={iMarkers}
              rvColors={rvColors}
              toggles={[
                { key: 'levels', label: 'Daily levels', on: showLevels },
                { key: 'isma', label: 'Intraday SMAs', on: showISma },
                { key: 'rv', label: 'RVOL colors', on: rvColors },
              ]}
              onToggle={(k) => (k === 'levels' ? setShowLevels : k === 'isma' ? setShowISma : setRvColors)((v) => !v)}
            />
          </>
        ) : (
          <div className="placeholder">
            {error ? (
              <>
                <p>{error}</p>
                <button className="btn" onClick={loadNext}>Try again</button>
              </>
            ) : (
              <p>Finding a chart…</p>
            )}
          </div>
        )}
      </main>

      <footer className="decide">
        {!rev ? (
          <>
            <span className="hint">{mode === 1
              ? 'Day 0 opens next. Entry at the open, stop at the day’s low/high, exit at the close.'
              : 'First 20 min of Day 0 shown. Entry at the close of bar 2, stop at the 2-bar low/high, exit at the close.'}</span>
            <div className="actions">
              <button className="btn long" disabled={!ch || busy} aria-pressed={decision === 'long'} onClick={() => decide('long')}>Long <kbd>L</kbd></button>
              <button className="btn short" disabled={!ch || busy} aria-pressed={decision === 'short'} onClick={() => decide('short')}>Short <kbd>S</kbd></button>
              <button className="btn" disabled={!ch || busy} aria-pressed={decision === 'skip'} onClick={() => decide('skip')}>Skip <kbd>K</kbd></button>
            </div>
            {error && ch && <span className="err" role="alert">{error}</span>}
          </>
        ) : (
          <>
            <div className="reveal" role="status">
              <strong className="ticker">{rev.symbol}</strong>
              <span className="name">{rev.name}</span>
              <span className="date">{rev.date} · {rev.market === 'TH' ? 'SET' : 'US'}</span>
              {result ? (
                <>
                  <span className={`badge ${result.ret > 0 ? 'win' : 'loss'}`}>{result.ret > 0 ? 'Win' : 'Loss'}</span>
                  <span className={result.ret > 0 ? 'pos' : 'neg'}>{pct(result.ret)}</span>
                  <span>{result.r == null ? 'R —' : `${result.r >= 0 ? '+' : ''}${result.r.toFixed(2)} R`}</span>
                </>
              ) : (
                <span className="muted">
                  Skipped. Long {pct(rev.outcomes.long.ret)} ({rev.outcomes.long.r?.toFixed(2) ?? '—'} R),
                  short {pct(rev.outcomes.short.ret)} ({rev.outcomes.short.r?.toFixed(2) ?? '—'} R)
                </span>
              )}
            </div>
            {sessDone
              ? <button className="btn primary" onClick={endSession}>See review <kbd>N</kbd></button>
              : <button className="btn primary" onClick={loadNext} disabled={busy}>Next chart <kbd>N</kbd></button>}
          </>
        )}
      </footer>

      {reviewing && <Review recs={reviewing} onClose={closeReview} />}
      {showStats && <Stats recs={recs} onClear={() => { save([]); setRecs([]); }} />}
    </div>
  );
}
