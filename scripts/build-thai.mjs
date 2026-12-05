// Rebuilds data/th-top100.json: the 100 largest SET stocks by market cap, from TradingView's screener.
import { writeFileSync } from 'node:fs';
const r = await fetch('https://scanner.tradingview.com/thailand/scan', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ columns: ['name', 'description'],
    filter: [{ left: 'exchange', operation: 'equal', right: 'SET' }, { left: 'type', operation: 'in_range', right: ['stock'] }],
    sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' }, range: [0, 100] }),
});
if (!r.ok) throw new Error(`scanner ${r.status}`);
const rows = (await r.json()).data.map((x) => ({ symbol: x.d[0], name: x.d[1] }));
if (rows.length < 90) throw new Error(`only ${rows.length} rows`);
writeFileSync(new URL('../data/th-top100.json', import.meta.url), JSON.stringify(rows, null, 1) + '\n');
console.log(rows.length, 'stocks');
