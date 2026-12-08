/**
 * Long Tail Backtester — CoinGecko/GeckoTerminal parsing tests.
 * Run:  node tests/test_coingecko.js
 * Exits 0 when every case passes, 1 otherwise.
 * Pure functions only — no network calls. Fixtures are inline, shaped
 * exactly like the real API responses (verified live 2026-12-08).
 */
const CG = require('../coingecko.js');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL  ' + name + ' — ' + e.message);
  }
}

function eq(actual, expected, what) {
  if (actual !== expected) throw new Error(what + ': expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

function near(actual, expected, tol, what) {
  if (typeof actual !== 'number' || Math.abs(actual - expected) > tol) {
    throw new Error(what + ': expected ' + expected + ' ± ' + tol + ', got ' + actual);
  }
}

// --- pricesToBars ---------------------------------------------------------

check('pricesToBars: first bar is flat, later bars derive OHLC from closes', () => {
  const bars = CG.pricesToBars([
    [1765238400000, 100],
    [1765324800000, 110],
    [1765411200000, 105]
  ]);
  eq(bars.length, 3, 'bar count');
  eq(bars[0].open, 100, 'bar0 open');
  eq(bars[0].high, 100, 'bar0 high');
  eq(bars[0].low, 100, 'bar0 low');
  eq(bars[0].close, 100, 'bar0 close');
  eq(bars[1].open, 100, 'bar1 open = prev close');
  eq(bars[1].high, 110, 'bar1 high');
  eq(bars[1].low, 100, 'bar1 low');
  eq(bars[1].close, 110, 'bar1 close');
  eq(bars[2].open, 110, 'bar2 open');
  eq(bars[2].high, 110, 'bar2 high');
  eq(bars[2].low, 105, 'bar2 low');
  eq(bars[2].t, 1765411200, 'bar2 t is seconds');
});

check('pricesToBars: empty input gives empty output', () => {
  eq(CG.pricesToBars([]).length, 0, 'empty');
});

// --- markets parsing / long tail ------------------------------------------

const MARKETS_FIXTURE = [
  { id: 'solana', symbol: 'sol', name: 'Solana', current_price: 60, market_cap: 35600000000, market_cap_rank: 6, total_volume: 1000000000, price_change_percentage_24h: -2, ath_change_percentage: -79.5, image: 'x' },
  { id: 'bonk', symbol: 'bonk', name: 'Bonk', current_price: 0.0000019, market_cap: 167000000, market_cap_rank: 120, total_volume: 50000000, price_change_percentage_24h: 5, ath_change_percentage: -96.7, image: 'x' },
  { id: 'tiny-coin', symbol: 'tiny', name: 'Tiny Coin', current_price: 0.02, market_cap: 5000000, market_cap_rank: 900, total_volume: 100000, price_change_percentage_24h: 10, ath_change_percentage: -92, image: 'x' },
  { id: 'micro-coin', symbol: 'micro', name: 'Micro Coin', current_price: 0.001, market_cap: 50000, market_cap_rank: 2000, total_volume: 1000, price_change_percentage_24h: 0, ath_change_percentage: -99, image: 'x' },
  { id: 'tether', symbol: 'usdt', name: 'Tether', current_price: 1, market_cap: 171000000000, market_cap_rank: 3, total_volume: 40000000000, price_change_percentage_24h: 0, ath_change_percentage: -24, image: 'x' },
  { id: 'usd-coin', symbol: 'usdc', name: 'USDC', current_price: 1, market_cap: 69000000000, market_cap_rank: 4, total_volume: 14000000000, price_change_percentage_24h: 0, ath_change_percentage: -4, image: 'x' }
];

check('parseMarkets keeps the fields the app needs', () => {
  const out = CG.parseMarkets(MARKETS_FIXTURE);
  eq(out.length, 6, 'count');
  eq(out[0].id, 'solana', 'id');
  eq(out[0].symbol, 'SOL', 'symbol uppercased');
  eq(out[0].marketCap, 35600000000, 'mcap');
  eq(out[0].athChangePct, -79.5, 'ath change');
});

check('longTail keeps $100K-$100M and drops stablecoins and majors', () => {
  const out = CG.longTail(MARKETS_FIXTURE);
  const ids = out.map(function (t) { return t.id; });
  eq(ids.length, 1, 'count');
  eq(ids[0], 'tiny-coin', 'only the $5M token');
});

check('longTail upper bound is $100M (BONK at $167M is out)', () => {
  const out = CG.longTail(MARKETS_FIXTURE);
  if (out.some(function (t) { return t.id === 'bonk'; })) throw new Error('BONK should be above the long-tail cap');
});

check('fallenStars keeps tokens down more than 80% from ATH', () => {
  const out = CG.fallenStars(MARKETS_FIXTURE);
  const ids = out.map(function (t) { return t.id; }).sort();
  eq(ids.join(','), 'bonk,micro-coin,tiny-coin', 'fallen stars');
});

// --- GeckoTerminal parsing -------------------------------------------------

check('parsePools reads name, dex, liquidity and 24h volume', () => {
  const resp = { data: [
    { id: 'solana_abc', type: 'pool', attributes: { address: 'abc', name: 'Bonk / SOL', reserve_in_usd: '184985.5', volume_usd: { h24: '250430.1' }, fdv_usd: '14258138', pool_created_at: '2026-10-07T01:44:30Z' }, relationships: { dex: { data: { id: 'orca', type: 'dex' } } } },
    { id: 'solana_def', type: 'pool', attributes: { address: 'def', name: 'Bonk / USDC', reserve_in_usd: '188181', volume_usd: { h24: '238084' }, fdv_usd: '9000000', pool_created_at: '2026-09-01T00:00:00Z' }, relationships: { dex: { data: { id: 'meteora', type: 'dex' } } } }
  ]};
  const out = CG.parsePools(resp);
  eq(out.length, 2, 'count');
  eq(out[0].name, 'Bonk / SOL', 'name');
  eq(out[0].dex, 'orca', 'dex');
  near(out[0].liquidityUsd, 184985.5, 0.01, 'liquidity');
  near(out[0].volume24h, 250430.1, 0.01, 'volume');
  eq(out[1].dex, 'meteora', 'dex 2');
});

check('parsePoolOhlcv reverses newest-first into ascending bars', () => {
  const resp = { data: { attributes: { ohlcv_list: [
    [1796688000, 1.9e-6, 1.96e-6, 1.87e-6, 1.89e-6, 231321],
    [1796601600, 2.0e-6, 2.1e-6, 1.95e-6, 2.05e-6, 200000],
    [1796515200, 2.1e-6, 2.2e-6, 2.0e-6, 2.1e-6, 190000]
  ] } } };
  const out = CG.parsePoolOhlcv(resp);
  eq(out.length, 3, 'count');
  eq(out[0].t, 1796515200, 'first is oldest');
  eq(out[2].t, 1796688000, 'last is newest');
  near(out[0].close, 2.1e-6, 1e-12, 'first close');
  near(out[2].volume, 231321, 0.01, 'last volume');
});

check('parseTrending reads coin ids from the trending response', () => {
  const resp = { coins: [
    { item: { id: 'bonk', symbol: 'bonk', name: 'Bonk' } },
    { item: { id: 'solana', symbol: 'sol', name: 'Solana' } }
  ] };
  const out = CG.parseTrending(resp);
  eq(out.length, 2, 'count');
  eq(out[0].id, 'bonk', 'id');
  eq(out[0].symbol, 'BONK', 'symbol');
});

check('datasetFromChart builds a dataset the engine can run', () => {
  const chart = { prices: [] };
  for (let i = 0; i < 100; i++) chart.prices.push([1765238400000 + i * 86400000, 100 + i]);
  const ds = CG.datasetFromChart('test-coin', 'TEST', 'Test Coin', chart, 'test source');
  eq(ds.bars.length, 100, 'bars');
  eq(ds.mode, 'live', 'mode');
  eq(ds.derivedBars, true, 'derived flag');
  eq(ds.start, '2025-12-09', 'start date');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
