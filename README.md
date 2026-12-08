# Long Tail Backtester

Pick a Solana token — majors, trending, or the long tail — and backtest a
trading strategy on real CoinGecko price history, with the token's onchain
DEX pools alongside. Built for the **Long Tail hackathon** (CoinGecko API ×
Superteam, Trading & Financial Markets track). Solo entry. Static web app:
no build step, no server, no tracking. GitHub Pages-ready.

## What it does

- **Solana token picker:** Long Tail (market cap $100K–$100M, no
  stablecoins), Trending, Fallen stars (down >80% from ATH — no
  survivorship bias), and Majors (BTC, ETH, XRP, SOL, Gold). Search any
  CoinGecko id (e.g. `bonk`, `raydium`).
- **Real CoinGecko history:** 365 days of daily closes per token, fetched
  live from the CoinGecko API. If the fetch fails (rate limit, network),
  it falls back to bundled sample histories (SOL, BONK, RAY) and says so.
- **Strategies:** Trend (EMA 9/21 crossover), Mean reversion (RSI 14,
  buy < 30 / sell > 70), Breakout (Donchian 20/10).
- **Periods:** 6M / 1Y / 2Y (capped by the 365-day CoinGecko history).
- **Honest long-tail costs:** a slippage setting (0% / 0.1% / 0.5% / 1%
  per side) on top of the 0.1% fee, shown next to every result — because a
  low-liquidity token costs more to trade than SOL.
- **Results:** equity-curve chart (strategy vs buy-and-hold), stat cards
  (total return, final value, max drawdown, win rate, trades, price move),
  a full trade list with per-trade P&L, and a "beat / trailed the benchmark
  by Xpp" verdict line.
- **Onchain panel:** the selected token's top Solana DEX pools
  (GeckoTerminal: DEX, pair, liquidity, 24h volume, FDV) and its mint
  address, plus trending Solana pools.
- **One click:** BONK · Trend, SOL · Trend, RAY · Trend, BONK · Mean rev.

## What was built from 1 Dec 2026 (new for this hackathon)

Backtest Studio (Arbiter Hacks V1, Nov 2026) backtested 5 majors on
bundled Kraken/Yahoo data. Everything below is new in this project,
built from 1 Dec 2026:

- **CoinGecko-powered Solana token backtesting** (`coingecko.js`,
  `app.js`): token discovery from the CoinGecko API (Solana ecosystem,
  trending, search), 365-day price history per token, and the
  long-tail / fallen-stars lists.
- **Solana onchain panel** (`app.js` + GeckoTerminal): top DEX pools per
  token and trending Solana pools.
- **Slippage** (`engine.js` + UI): a per-side slippage option on top of
  the 0.1% fee, applied to the strategy and to buy-and-hold alike.
- **Rebrand + new UI** (`index.html`, `styles.css`): token picker,
  slippage control, onchain panel, API-key input.
- **Bundled CoinGecko samples** (`data/solana.json`, `data/bonk.json`,
  `data/raydium.json`): real 365-day CoinGecko histories, fetched
  2026-12-08, as the offline/rate-limit fallback.
- **Tests** (`tests/test_coingecko.js`, slippage tests in
  `tests/test_engine.js`).

Reused from Backtest Studio, unchanged in behaviour: the deterministic
backtest engine (`engine.js`, plus the additive slippage option), the SVG
equity-curve chart, stat cards and trade table, and the 5 majors with
their bundled Kraken/Yahoo datasets.

## How CoinGecko API is used

CoinGecko API data is the core of the product — without it there is no
token list and no price history. Data by CoinGecko API is shown wherever
data appears.

Free public API (`https://api.coingecko.com/api/v3`, no key needed):
- `GET /coins/markets?vs_currency=usd&category=solana-ecosystem` —
  token discovery (top 250 by market cap), filtered client-side to the
  long tail ($100K–$100M, stablecoins excluded) and to fallen stars
  (down >80% from ATH).
- `GET /search/trending` — trending coins (Solana ones kept).
- `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily`
  — 366 daily closes per token. The free API returns closes, not OHLC,
  so daily bars are derived as open = previous close, high/low = the
  higher/lower of the two closes. This is stated in the app.
- `GET /coins/{id}` — coin detail, only for `platforms.solana` (the
  token's mint address) used to query its pools.

Onchain data comes from GeckoTerminal (`https://api.geckoterminal.com/api/v2`,
free, no key): `/networks/solana/trending_pools`,
`/networks/solana/tokens/{mint}/pools`, and
`/networks/solana/pools/{address}/ohlcv/day`.

An optional Analyst key (free until 31 Dec; claim it via the Long Tail
access form by 12 Dec) switches the CoinGecko client to the Pro API
(`https://pro-api.coingecko.com/api/v3`, `x-cg-pro-api-key`) for 500k
calls and 500 RPM. The key is entered in the app UI and stored in the
browser's localStorage only — it is never committed (see `.env.example`)
and never sent anywhere except CoinGecko.

## How Solana is used

- The entire token universe is Solana: CoinGecko's `solana-ecosystem`
  category, Solana mint addresses, and Solana DEX pools (Orca, Raydium,
  Meteora) from GeckoTerminal onchain data.
- Backtests run on real Solana token price history, including long-tail
  tokens that only exist on Solana DEXs — and tokens that have since
  crashed, so there is no survivorship bias.
- Paper trading only; no wallet, no transactions. (The track FAQ
  confirms paper trading is fine, and mainnet or devnet both count.)

## The rules — same for every run

- $10,000 starting equity, long-only spot. No leverage, no shorting.
- 0.1% fee on every buy and every sell — and on buy-and-hold's entry and
  exit too. Slippage (0% / 0.1% / 0.5% / 1%) is added on both sides.
- Signals are computed on the daily close and executed at that close.
- 30-bar warmup: every strategy and the benchmark start at the close of
  bar 30, so the comparison is fair.
- Win rate counts completed round trips where the sell price was above the
  buy price.

## Run it

```sh
cd long-tail-backtester
python3 -m http.server 8131
# open http://localhost:8131 — or just open index.html directly
```

`?data=bundled` forces the bundled sample datasets and skips the live
CoinGecko attempt (useful for demos and deterministic tests).

Optional: create a `.env` file (see `.env.example`) with
`COINGECKO_API_KEY=...` for local development, or paste the key into the
app's API-key box. The app works without a key on the free endpoints.

## Tests

```sh
node tests/test_engine.js      # unit tests incl. reproduction targets + slippage
node tests/test_coingecko.js   # CoinGecko/GeckoTerminal parsing + bar conversion
npm test                       # both (needs Playwright only for e2e, if present)
```

- Unit tests: **29/29 pass**, including all 12 original reproduction
  targets (slippage 0 reproduces them exactly) and 5 new slippage /
  CoinGecko-token tests.
- CoinGecko tests: **10/10 pass** (parsing, long-tail/fallen-stars
  filters, pool + OHLCV parsing, bar conversion). No network calls.

## Screenshots

(Taken during verification — see `screenshots/`.)
- BONK · Trend on the bundled sample: trend vs buy-and-hold.
- Token picker: Long Tail list.
- Onchain pools panel for BONK.

## Files

- `index.html`, `styles.css`, `app.js` — the app.
- `engine.js` — the backtesting engine (UMD: same code in the browser and
  in Node). A faithful port of the Backtest Studio engine, plus the
  slippage option.
- `coingecko.js` — CoinGecko + GeckoTerminal client (UMD, same code in
  the browser and in Node).
- `data/*.json` — bundled datasets: `solana.json`, `bonk.json`,
  `raydium.json` (CoinGecko, fetched 2026-12-08) and the original majors
  (`btc.json`, `eth.json`, `xrp.json`, `sol.json`, `gold.json` — Kraken /
  Yahoo Finance, Nov 2026).
- `tests/` — unit + CoinGecko parsing tests.
- `screenshots/` — verification screenshots.

## Disclaimer

Backtests are not predictions. A strategy that won over the last year can
lose over the next. Nothing here is financial advice.
