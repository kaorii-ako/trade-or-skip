# Trade or Skip

Practice tool: you see a random historical chart (daily + 10 min) with the ticker and dates hidden, decide **Long / Short / Skip**, then see what Day 0 did. Your decisions and stats live in the browser (localStorage) with CSV export.

## Rules (V1)

- Entry at Day 0 regular-session open, exit at the regular-session close.
- Stop: Day 0 low for a long, Day 0 high for a short. Risk = |entry − stop|.
- Return % = (exit − entry) / entry (sign flipped for shorts). R = (exit − entry) / risk (flipped for shorts; blank if risk is 0).
- Skips store what a long and a short would have done, shown separately from the main stats.

## Rules (V2)

Switch with **V1 / V2** in the top bar. V2 also shows the first two regular-session 10 min bars of Day 0 (09:30–09:50 ET for US, 10:00–10:20 for SET) with their volume.

- Entry at the close of the 2nd bar, exit at the regular-session close.
- Stop: low of the first 2 bars for a long, high of the first 2 bars for a short.
- Same return, R and stats math. Stats can be filtered by mode (All / V1 / V2).

Day 0 prices: open, high and low come from the regular-session 10 min bars. The close is the official daily close for US Yahoo data, and the last regular bar's close otherwise (Yahoo's SET daily open is often just the previous close, so it is not used).

## Data

| Market | Source | Range |
| --- | --- | --- |
| US (default) | Yahoo Finance, no key | Day 0 within the last ~60 days (Yahoo only keeps 5 min bars that long). Extended-hours bars have no volume. |
| US with Alpaca keys | Alpaca Market Data, free plan, `feed=sip`, split-adjusted | Day 0 from early 2017 to yesterday, full pre/post volume |
| Thai (top 100 SET by market cap) | TradingView 5 min (unofficial websocket, ~4 months), Yahoo `.BK` daily; Yahoo 5 min as fallback | Day 0 within the last ~75 sessions |

- 5 min bars are aggregated to 10 min on the server. Extended hours (04:00–09:30 and 16:00–20:00 ET) are shaded.
- Universe: `data/sp500.json` and `data/th-top100.json` (current members, so there is survivorship bias for older dates; refresh Thai with `node scripts/build-thai.mjs`). US: 20-day average daily volume before Day 0 above 1,000,000 shares. Thai: 20-day average traded value above 1,000,000 THB/day, relaxed to 500,000 if nothing passes after 15 tries.
- Review shows the 40 trading days after Day 0 (fewer for recent trades).
- Earnings days: `data/earnings-us.json`, built from SEC EDGAR 8-K Item 2.02 filings (2016 onward, ~22k events). Day 0 = first session that opens after the filing time. Refresh with `npm run build-earnings`.
- Half days, halts and thin sessions are skipped by rerolling.

## No lookahead

`POST /api/challenge` returns only bars up to the end of Day −1 (V2: up to the end of Day 0's 2nd regular bar), with real timestamps replaced by "Day −n HH:MM" labels, plus an encrypted token (AES-256-GCM) holding the ticker and date. Day 0, the ticker and the date are sent only by `POST /api/reveal`, after you post a decision. You can check this in the network tab.

## Setup

```bash
npm install
cp .env.example .env.local   # optional: add Alpaca keys for 10 years of US history
npm run dev                  # http://localhost:3000
npm test                     # unit tests
```

## Deploy to Vercel

1. Push this folder to a Git repo and import it in Vercel (framework: Next.js, no build settings needed). Or run `npx vercel` from this folder.
2. Optional env vars (Project → Settings → Environment Variables):
   - `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`: free keys from alpaca.markets. With them, US charts come from Alpaca SIP (2017→now). Without them, US uses Yahoo (last ~60 days).
   - `TOKEN_SECRET`: any long random string, used to encrypt the challenge token. If missing, the Alpaca secret is used. Set it if you run without Alpaca keys, or the token key falls back to a built-in dev value.
3. Deploy. API routes allow up to 60 s (`maxDuration`) because a reroll can need several fetches.

The server cache is in-memory per instance, and Alpaca calls are throttled to 190/min per instance.
