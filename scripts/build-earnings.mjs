// Builds data/earnings-us.json from SEC EDGAR: 8-K filings with Item 2.02 (Results of Operations).
// Output: { "AAPL": ["2026-11-02T21:30:00.000Z", ...] } — filing acceptance times (UTC), 2016 onward.
// Run: npm run build-earnings  (~1–3 min; SEC allows 10 req/s)
import fs from 'node:fs';

const UA = { 'User-Agent': 'TradeOrSkip research tool admin@example.com' };
const FROM = '2016-01-01';
const sp = JSON.parse(fs.readFileSync('data/sp500.json', 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let i = 0; i < 3; i++) {
    await sleep(120);
    const r = await fetch(url, { headers: UA });
    if (r.ok) return r.json();
    await sleep(1000);
  }
  throw new Error('fetch failed ' + url);
}

function pick(f, out) {
  for (let i = 0; i < f.form.length; i++) {
    if (f.form[i] === '8-K' && (f.items[i] || '').split(',').includes('2.02') && f.filingDate[i] >= FROM)
      out.add(new Date(f.acceptanceDateTime[i]).toISOString());
  }
}

const result = {};
for (const { symbol, cik } of sp) {
  try {
    const pad = String(cik).padStart(10, '0');
    const sub = await get(`https://data.sec.gov/submissions/CIK${pad}.json`);
    const dates = new Set();
    pick(sub.filings.recent, dates);
    for (const file of sub.filings.files || []) if (file.filingTo >= FROM) pick(await get(`https://data.sec.gov/submissions/${file.name}`), dates);
    result[symbol] = [...dates].sort();
  } catch (e) {
    console.error(symbol, e.message);
  }
}
fs.writeFileSync('data/earnings-us.json', JSON.stringify(result));
console.log('done', Object.keys(result).length, 'tickers');
