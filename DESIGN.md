# Long Tail Backtester — Design

## Hackathon
Long Tail — CoinGecko API × Superteam, on Superteam Earn.
Track: **Trading & Financial Markets**.
Prizes (USDC to 1st–3rd): 1st $3,000 + 1-year CoinGecko API Lite plan,
2nd $2,000 + Lite, 3rd $1,250 + Lite; 4th/5th Analyst plan (no cash).
Submissions close **15 Dec 2026 23:59 UTC** (= Tue 16 Dec 00:59 WAT). Results 22 Dec.
Listing: https://superteam.fun/earn/hackathon/long-tail
Track page: https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/

## The idea
A backtester for Solana's long tail, powered by CoinGecko. Backtest Studio
(Arbiter Hacks V1, Nov 2026) backtested 5 majors on bundled Kraken/Yahoo
data. The **new feature built from 1 Dec 2026** — the part this entry is
judged on — is:

1. **CoinGecko-powered Solana token backtesting.** Pick any Solana token
   (majors, trending, or the long tail: $100K–$100M market cap), fetch its
   real 365-day price history from the CoinGecko API, and backtest the same
   three strategies on it. No survivorship bias: the list includes tokens
   that have since crashed or died, because CoinGecko keeps them.
2. **Solana onchain panel.** For the selected token, show its top Solana DEX
   pools (GeckoTerminal onchain data: DEX, pair, liquidity, 24h volume) and
   its mint address, plus trending Solana pools. This is the meaningful
   Solana integration.
3. **Honest long-tail costs.** A slippage setting (0% / 0.1% / 0.5% / 1%
   per side) shown next to every result, because a low-liquidity token
   costs more to trade than SOL. The fee (0.1%) and slippage are both
   applied to the strategy and stated on the results.

This matches the track's own first idea ("DEX strategy backtester without
survivorship bias… with fees and slippage assumptions shown next to every
result").

## What it does (user flow)
1. Open the app. A token picker shows three lists: **Long Tail**
   ($100K–$100M market cap, stablecoins excluded), **Trending** (CoinGecko
   trending, Solana tokens), and **Majors** (SOL and the original 5 assets).
   A search box resolves any CoinGecko coin id (e.g. `bonk`, `dogwifhat`).
   "Fallen stars" preset: tokens down >80% from ATH — the no-survivorship-
   bias demo.
2. Pick a token + strategy (Trend EMA 9/21, Mean reversion RSI 14,
   Breakout Donchian 20/10) + period (6M / 1Y / 2Y, capped by the 365-day
   CoinGecko history) + slippage. Run.
3. Results: equity curve (strategy vs buy-and-hold), total return, final
   value, max drawdown, win rate, trades, price move, and the full trade
   list — plus the fee/slippage assumptions and the data source, stated
   on the page. The onchain panel shows the token's top Solana pools.
4. Everything is labelled live vs bundled: if the CoinGecko fetch fails
   (rate limit, network), the app falls back to bundled sample histories
   (SOL, BONK, + one more) and says so. Nothing is ever presented as live
   when it is bundled.

## CoinGecko endpoints used (all verified live 8 Dec 2026)
Free public API (`https://api.coingecko.com/api/v3`, no key needed for
development; rate-limited, ~10–30 calls/min):
- `GET /coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250`
  — token discovery (id, symbol, name, price, market cap, ATH change).
  Filtered client-side to the long tail ($100K–$100M, no stablecoins).
- `GET /search/trending` — trending coins (Solana ones kept).
- `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily`
  — 366 daily closes. Converted to daily bars: open = previous close,
  high = max(close, prev close), low = min(close, prev close),
  close = price. This derivation is stated in the app and README.
  (The free OHLC endpoint only covers 30 days, too short for a backtest.)
- `GET /coins/{id}` — coin detail, only for `platforms.solana`
  (the token's mint address) used to query its pools.

Onchain (GeckoTerminal, `https://api.geckoterminal.com/api/v2`, free, no key):
- `GET /networks/solana/trending_pools` — trending Solana pools strip.
- `GET /networks/solana/tokens/{mint}/pools` — the selected token's top
  pools (DEX, pair, liquidity in USD, 24h volume).
- `GET /networks/solana/pools/{address}/ohlcv/day?aggregate=1&limit=30`
  — real pool OHLCV (verified; list is newest-first, reversed in code).
  Shown in the onchain panel as the pool's recent price action.

Optional Analyst key (free until 31 Dec; claim via the access form by
12 Dec 23:59 UTC — see below): switches the CoinGecko client to
`https://pro-api.coingecko.com/api/v3` with `x-cg-pro-api-key`, giving
500k calls and 500 RPM plus the pro onchain endpoints. The key is entered
in the app UI (stored in localStorage only) or in `.env` for local dev —
never committed. The app works without it.

## How Solana is used
- The entire token universe is Solana: CoinGecko's `solana-ecosystem`
  category, Solana mint addresses, and Solana DEX pools (Orca, Raydium,
  Meteora) from GeckoTerminal onchain data.
- Backtests run on real Solana token price history, including long-tail
  tokens that only exist on Solana DEXs.
- Paper trading only; no wallet, no transactions (mainnet or devnet both
  acceptable to the track; the FAQ confirms paper trading is fine).

## Reuse vs new
Reused from Backtest Studio (Nov 2026, untouched in its own repo):
- `engine.js` — the deterministic backtest engine (EMA/RSI/Donchian,
  $10k, 0.1% fee, 30-bar warmup, buy-and-hold benchmark). Copied as the
  base, plus one additive change: an options parameter
  `{ fee, slippage }` (defaults = original behaviour) so long-tail
  slippage can be applied per side. Original results unchanged by default.
- The UI shell and chart (SVG equity curve, stat cards, trade table).
- The 5 original assets + bundled Kraken/Yahoo data stay as the
  "Majors / bundled" fallback.

New in this project (Dec 2026):
- `coingecko.js` — CoinGecko + GeckoTerminal client, caching, bar
  conversion, token-list filtering, rate-limit handling.
- `app.js` — rewritten UI: token picker (Long Tail / Trending / Majors /
  search / Fallen stars), slippage control, onchain pools panel,
  live-vs-bundled labelling for CoinGecko data.
- `index.html` / `styles.css` — rebranded "Long Tail Backtester".
- `data/` — bundled sample CoinGecko histories (SOL, BONK, +1) as the
  offline/rate-limit fallback.
- `tests/` — engine unit tests (original 24 + slippage tests) and a
  CoinGecko parsing/bar-conversion test suite (no network).
- `README.md` — with "What was built from 1 Dec", "How CoinGecko API is
  used", "How Solana is used", `.env.example`, screenshots.
- Attribution: "Data by CoinGecko API" wherever data is shown, and
  "Onchain data by GeckoTerminal", per the attribution guide.

## API key — claim process (Temz must do this)
Form: https://tally.so/r/4arjxO — "CoinGecko API × Superteam Solana
Hackathon | Claim your Analyst access". Deadline **12 Dec 23:59 UTC**.
Fields it asks for:
1. Email address (the key is emailed here)
2. Name
3. X (Twitter) handle or profile link (optional)
4. Link to Superteam Earn profile (used to match the registration)
5. GitHub profile URL (optional)
6. Country of residence (required, for eligibility)
The app works without the key (free endpoints), but the key gives the
higher limits and pro onchain endpoints. Do NOT submit the form from
here — Temz fills it in himself.

## Scope guardrails
- One working backtester with real CoinGecko Solana data. Not a trading
  bot, not a wallet, not a multi-page platform.
- Static web app, no build step, no server, no tracking — same as
  Backtest Studio (GitHub Pages-ready).
- Demo video (later, ≤3 min): pick a long-tail token, run a backtest,
  show the onchain pools, show a "fallen star" that lost money.
- Do not publish the repo, do not submit to Superteam, do not make the
  video in this step.

## Verification plan
- `node tests/test_engine.js` (unit, incl. reproduction targets +
  slippage) and `node tests/test_coingecko.js` (parsing/conversion).
- Headless check: app loads, token list renders from CoinGecko (or
  bundled fallback), a backtest runs end-to-end on a CoinGecko token and
  shows results, onchain pools render, zero console/page errors.
