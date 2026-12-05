import type { Side } from './trade';

export type Decision = Side | 'skip';
export type Rec = {
  id: string;
  at: string; // when decided (ISO)
  mode: 'V1' | 'V2';
  decision: Decision;
  market: 'US' | 'TH';
  symbol: string;
  name: string;
  date: string; // Day 0
  open: number;
  high: number;
  low: number;
  close: number;
  entry: number;
  exit: number;
  stopLong: number;
  stopShort: number;
  ret: number | null; // taken trades only
  r: number | null;
  longRet: number;
  longR: number | null;
  shortRet: number;
  shortR: number | null;
  session?: string; // play session id
  token?: string; // lets the review fetch what happened next
};

const KEY = 'tos.history.v1';

export function load(): Rec[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
}

export function save(recs: Rec[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(recs));
  } catch {
    /* storage full or blocked: keep the in-memory copy */
  }
}

const COLS: (keyof Rec)[] = ['at', 'mode', 'decision', 'market', 'symbol', 'name', 'date', 'open', 'high', 'low', 'close', 'entry', 'exit', 'stopLong', 'stopShort',
  'ret', 'r', 'longRet', 'longR', 'shortRet', 'shortR', 'session'];

export function toCSV(recs: Rec[]): string {
  const cell = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [COLS.join(','), ...recs.map((r) => COLS.map((c) => cell(r[c])).join(','))].join('\n');
}
