/**
 * Long Tail Backtester — UI.
 *
 * Two kinds of token:
 *  - Majors (BTC, ETH, XRP, SOL, Gold): the original Backtest Studio assets,
 *    bundled Kraken/Yahoo daily data, with an optional live Kraken fetch.
 *  - CoinGecko Solana tokens: discovered from the CoinGecko API
 *    (solana-ecosystem markets, trending, search), history from
 *    /coins/{id}/market_chart (365d daily closes -> derived daily bars).
 *    Bundled sample histories (SOL, BONK, RAY) are the fallback when the
 *    live fetch fails (rate limit, network) — and the label always says so.
 *
 * Onchain panel: the selected token's top Solana DEX pools from
 * GeckoTerminal, plus trending Solana pools. Needs the token's mint address
 * (from CoinGecko coin detail; SOL uses the wSOL mint).
 *
 * The engine (engine.js) is deterministic and identical to Backtest Studio,
 * plus a slippage option. The same code runs the Node test suite.
 */
(function () {
  'use strict';

  var BS = window.BacktestStudio;
  var CG = window.LongTailCG;

  var WSOL_MINT = 'So11111111111111111111111111111111111111112';

  // --- Token catalogue -------------------------------------------------------
  // Majors: original Backtest Studio assets (bundled data, optional live Kraken).
  var MAJORS = {
    btc:  { kind: 'major', id: 'btc',  symbol: 'BTC',  name: 'Bitcoin',  file: 'data/btc.json',  kraken: 'XBTUSD' },
    eth:  { kind: 'major', id: 'eth',  symbol: 'ETH',  name: 'Ethereum', file: 'data/eth.json',  kraken: 'ETHUSD' },
    xrp:  { kind: 'major', id: 'xrp',  symbol: 'XRP',  name: 'XRP',      file: 'data/xrp.json',  kraken: 'XRPUSD' },
    sol:  { kind: 'major', id: 'sol',  symbol: 'SOL',  name: 'Solana',   file: 'data/sol.json',  kraken: 'SOLUSD', mint: WSOL_MINT },
    gold: { kind: 'major', id: 'gold', symbol: 'GOLD', name: 'Gold',     file: 'data/gold.json', kraken: null }
  };

  // Bundled CoinGecko sample tokens (fallback when the live fetch fails).
  var BUNDLED_CG = {
    solana:  { kind: 'cg', id: 'solana',  symbol: 'SOL',  name: 'Solana',  file: 'data/solana.json',  mint: WSOL_MINT },
    bonk:    { kind: 'cg', id: 'bonk',    symbol: 'BONK', name: 'Bonk',    file: 'data/bonk.json',    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
    raydium: { kind: 'cg', id: 'raydium', symbol: 'RAY',  name: 'Raydium', file: 'data/raydium.json', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R' }
  };

  var PRESETS = [
    { token: 'bonk', strategy: 'trend', label: 'BONK · Trend' },
    { token: 'solana', strategy: 'trend', label: 'SOL · Trend' },
    { token: 'raydium', strategy: 'trend', label: 'RAY · Trend' },
    { token: 'bonk', strategy: 'meanReversion', label: 'BONK · Mean rev.' }
  ];

  var state = {
    token: BUNDLED_CG.bonk,
    strategy: 'trend',
    period: '2Y',
    slippage: 0,
    live: false,          // live CoinGecko/Kraken mode
    apiKey: null,
    client: null,         // CoinGecko client
    lists: { longtail: [], trending: [], fallen: [], majors: [] },
    listTab: 'longtail',
    bundled: {},          // file -> dataset
    liveData: {},         // token id -> dataset
    current: null,
    result: null,
    pools: [],
    poolsFor: null
  };

  // --- DOM helpers ---------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  function fmtPrice(x, token) {
    var dp = (token && (token.symbol === 'BONK' || (x !== 0 && Math.abs(x) < 0.01))) ? 6 : 2;
    if (x !== 0 && Math.abs(x) < 0.000001) dp = 8;
    return '$' + x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }
  function fmtUnits(x) { return x.toLocaleString('en-US', { maximumFractionDigits: 6 }); }
  function fmtSignedMoney(x) {
    return (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtMcap(x) {
    if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (x >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'K';
    return '$' + x;
  }
  function pctClass(x) { return x > 0 ? 'pos' : (x < 0 ? 'neg' : ''); }

  // --- CoinGecko client ------------------------------------------------------
  function makeClient() {
    state.client = CG.createClient({ apiKey: state.apiKey });
  }

  // --- Data loading ---------------------------------------------------------
  function loadBundledFile(file) {
    if (state.bundled[file]) return Promise.resolve(state.bundled[file]);
    return fetch(file).then(function (r) {
      if (!r.ok) throw new Error('bundled data missing: ' + file);
      return r.json();
    }).then(function (d) {
      d.mode = 'bundled';
      state.bundled[file] = d;
      return d;
    });
  }

  function fetchLiveCG(token) {
    return state.client.history(token.id, 365).then(function (chart) {
      var ds = CG.datasetFromChart(token.id, token.symbol, token.name, chart);
      ds.mint = token.mint || null;
      state.liveData[token.id] = ds;
      return ds;
    });
  }

  function fetchLiveKraken(token) {
    var url = 'https://api.kraken.com/0/public/OHLC?pair=' + token.kraken + '&interval=1440';
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 8000);
    return fetch(url, { signal: ctrl.signal }).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('Kraken HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      if (d.error && d.error.length) throw new Error('Kraken: ' + d.error.join('; '));
      var key = Object.keys(d.result).filter(function (k) { return k !== 'last'; })[0];
      var bars = d.result[key].map(function (row) {
        return { t: row[0], open: +row[1], high: +row[2], low: +row[3], close: +row[4] };
      });
      if (bars.length < 100) throw new Error('too few live bars');
      var ds = {
        id: token.id, symbol: token.symbol, name: token.name, pair: token.symbol + '/USD',
        source: 'Kraken public OHLC API (live fetch)',
        fetched: new Date().toISOString(),
        start: BS.fmtDate(bars[0].t), end: BS.fmtDate(bars[bars.length - 1].t),
        bars: bars, mode: 'live'
      };
      state.liveData[token.id] = ds;
      return ds;
    }).catch(function (e) { clearTimeout(timer); throw e; });
  }

  function setStatus(text, live) {
    var n = $('data-status');
    n.textContent = text;
    n.className = 'data-status' + (live ? ' live' : '');
  }

  function useDataset(ds) {
    state.current = ds;
    setStatus(
      (ds.mode === 'live' ? '● Live data — ' : 'Bundled data — ') +
      ds.source + ' · ' + ds.start + ' to ' + ds.end + ' · ' + ds.bars.length + ' daily bars' +
      (ds.derivedBars ? ' · bars derived from daily closes' : ''),
      ds.mode === 'live'
    );
  }

  function ensureData(token) {
    if (state.live && state.liveData[token.id]) return Promise.resolve(state.liveData[token.id]);
    if (state.live && token.kind === 'cg') {
      return fetchLiveCG(token).then(function (ds) {
        useDataset(ds);
        return ds;
      }).catch(function (err) {
        return loadBundledFile(token.file).then(function (ds) {
          useDataset(ds);
          setStatus('Live CoinGecko fetch failed (' + err.message + ') — using bundled sample · ' +
            ds.start + ' to ' + ds.end + ' · ' + ds.bars.length + ' daily bars', false);
          return ds;
        });
      });
    }
    if (state.live && token.kind === 'major' && token.kraken) {
      return fetchLiveKraken(token).then(function (ds) {
        useDataset(ds);
        return ds;
      }).catch(function (err) {
        return loadBundledFile(token.file).then(function (ds) {
          useDataset(ds);
          setStatus('Live fetch failed (' + err.message + ') — using bundled data · ' +
            ds.start + ' to ' + ds.end + ' · ' + ds.bars.length + ' daily bars', false);
          return ds;
        });
      });
    }
    return loadBundledFile(token.file).then(function (ds) {
      useDataset(ds);
      return ds;
    });
  }

  // --- Token lists -----------------------------------------------------------
  function tokenLabel(t) {
    var s = t.symbol;
    if (t.marketCap) s += ' · ' + fmtMcap(t.marketCap);
    if (t.athChangePct !== undefined && t.athChangePct !== null) s += ' · ' + t.athChangePct.toFixed(0) + '% from ATH';
    return s;
  }

  function renderTokenList() {
    var list = $('token-list');
    list.innerHTML = '';
    var items = [];
    if (state.listTab === 'majors') {
      items = Object.keys(MAJORS).map(function (k) { return MAJORS[k]; });
    } else {
      // Copy the list before prepending the bundled tokens, so we never
      // mutate the stored list (that would corrupt the note and the count).
      items = (state.lists[state.listTab] || []).slice();
      // Always show the bundled CG tokens first so the list is never empty.
      var bundled = Object.keys(BUNDLED_CG).map(function (k) { return BUNDLED_CG[k]; });
      bundled.forEach(function (b) {
        if (!items.some(function (t) { return t.id === b.id; })) items.unshift(b);
      });
    }
    if (!items.length) {
      list.appendChild(el('span', 'token-note', 'No tokens in this list yet.'));
      return;
    }
    items.slice(0, 24).forEach(function (t) {
      var b = el('button', 'pick token-btn' + (state.token.id === t.id ? ' active' : ''));
      b.textContent = tokenLabel(t);
      b.title = t.name + (t.marketCap ? ' — mcap ' + fmtMcap(t.marketCap) : '');
      b.addEventListener('click', function () { selectToken(t); });
      list.appendChild(b);
    });
    var note = $('token-list-note');
    if (state.listTab === 'majors') {
      note.textContent = 'Majors use the original Backtest Studio bundled data (Kraken / Yahoo Finance).';
    } else if (state.lists.longtail.length) {
      note.textContent = items.length + ' tokens · Long Tail = market cap $100K–$100M, no stablecoins · Data by CoinGecko API.';
    } else {
      note.textContent = 'Showing bundled sample tokens (SOL, BONK, RAY). Live CoinGecko lists load in the background — if they fail (rate limit), the bundled samples keep working.';
    }
  }

  function selectToken(t) {
    state.token = t;
    // Resolve the mint for onchain pools if we do not have it yet.
    var needMint = t.kind === 'cg' && !t.mint;
    var p = needMint
      ? state.client.coinDetail(t.id).then(function (d) {
          t.mint = (d.platforms && d.platforms.solana) || null;
          return t;
        }).catch(function () { return t; })
      : Promise.resolve(t);
    renderTokenList();
    p.then(function () {
      ensureData(state.token).then(function () { run(); loadPools(); });
    });
  }

  function loadTokenLists() {
    // Long tail + fallen stars from the markets list.
    state.client.solanaMarkets().then(function (tokens) {
      state.lists.longtail = CG.longTail(tokens);
      state.lists.fallen = CG.fallenStars(tokens);
      renderTokenList();
    }).catch(function () {
      // Keep the bundled tokens; the note explains it.
      renderTokenList();
    });
    state.client.trending().then(function (items) {
      state.lists.trending = items;
      if (state.listTab === 'trending') renderTokenList();
    }).catch(function () { /* trending is a nice-to-have */ });
  }

  // --- Onchain pools -----------------------------------------------------------
  function loadPools() {
    var token = state.token;
    var mint = token.mint || (token.kind === 'cg' ? null : null);
    var note = $('onchain-note');
    var body = $('pools-body');
    body.innerHTML = '';
    if (!mint) {
      note.textContent = 'No Solana mint address known for ' + token.name + ' — pools are unavailable for this token.';
      return;
    }
    note.textContent = 'Top Solana DEX pools for ' + token.name + ' (' + token.symbol + ') · mint ' + mint.slice(0, 8) + '…' + mint.slice(-4) + ' · Onchain data by GeckoTerminal.';
    state.client.tokenPools(mint).then(function (pools) {
      state.pools = pools;
      state.poolsFor = token.id;
      if (!pools.length) {
        note.textContent += ' No pools found for this token.';
        return;
      }
      pools.slice(0, 8).forEach(function (p) {
        var tr = el('tr');
        tr.appendChild(el('td', null, p.name));
        tr.appendChild(el('td', null, p.dex || '—'));
        tr.appendChild(el('td', null, p.liquidityUsd ? '$' + Math.round(p.liquidityUsd).toLocaleString('en-US') : '—'));
        tr.appendChild(el('td', null, p.volume24h ? '$' + Math.round(p.volume24h).toLocaleString('en-US') : '—'));
        tr.appendChild(el('td', null, p.fdvUsd ? '$' + Math.round(p.fdvUsd).toLocaleString('en-US') : '—'));
        body.appendChild(tr);
      });
    }).catch(function (e) {
      note.textContent = 'Could not load onchain pools (' + e.message + '). The backtest above is unaffected.';
    });
    // Trending pools strip (once).
    var tp = $('trending-pools');
    if (!tp.children.length) {
      state.client.trendingPools().then(function (pools) {
        pools.slice(0, 6).forEach(function (p) {
          var b = el('span', 'token-note', p.name + ' · ' + (p.dex || '') + ' · $' + Math.round(p.liquidityUsd || 0).toLocaleString('en-US') + ' liq');
          tp.appendChild(b);
        });
      }).catch(function () { /* strip is a nice-to-have */ });
    }
  }

  // --- Backtest + render ----------------------------------------------------
  function maxDrawdown(curve) {
    var peak = -Infinity, worst = 0;
    for (var i = 0; i < curve.length; i++) {
      if (curve[i].value > peak) peak = curve[i].value;
      var dd = peak ? (peak - curve[i].value) / peak : 0;
      if (dd > worst) worst = dd;
    }
    return worst * 100;
  }

  function run() {
    if (!state.current) return;
    var bars = BS.sliceByPeriod(state.current.bars, state.period);
    var res = BS.backtest(bars, state.strategy, { slippage: state.slippage });
    state.result = res;
    render(res);
  }

  function render(res) {
    var t = state.token;
    var strat = BS.STRATEGIES[state.strategy];
    $('result-title').textContent = t.name + ' (' + t.symbol + ') · ' + strat.name + ' · ' + state.period;

    var s = res.strategy, bh = res.buyAndHold;
    var diff = s.totalReturnPct - bh.totalReturnPct;
    var verdict = $('verdict');
    verdict.innerHTML =
      'Strategy <strong class="' + pctClass(s.totalReturnPct) + '">' + BS.fmtPct(s.totalReturnPct, true) + '</strong>' +
      ' vs buy &amp; hold <strong class="' + pctClass(bh.totalReturnPct) + '">' + BS.fmtPct(bh.totalReturnPct, true) + '</strong>' +
      ' — ' + (diff >= 0 ? 'beat' : 'trailed') + ' the benchmark by <strong class="' + pctClass(diff) + '">' +
      Math.abs(diff).toFixed(2) + 'pp</strong>';
    if (s.stillHolding) verdict.innerHTML += ' · <span title="The strategy is still holding at the end of the data.">still holding</span>';

    renderChart(res);
    $('chart-source').textContent =
      'Data: ' + state.current.source + ' · ' + state.current.start + ' to ' + state.current.end +
      ' · ' + res.bars + ' bars in this run · Start equity $10,000 · Fee 0.1% per side + slippage ' +
      (res.slippagePct).toFixed(1) + '% per side (' + res.costPerSidePct.toFixed(1) + '% total per side)' +
      (state.current.mode === 'bundled' ? ' · Bundled sample dataset' : ' · Live dataset') +
      ' · Data by CoinGecko API';

    var bhDd = maxDrawdown(res.buyAndHoldCurve);
    var stats = [
      { k: 'Total return', v: BS.fmtPct(s.totalReturnPct, true), cls: pctClass(s.totalReturnPct), s: 'vs BH ' + BS.fmtPct(bh.totalReturnPct, true) },
      { k: 'Final value', v: BS.fmtMoney(s.finalEquity), cls: '', s: 'BH ' + BS.fmtMoney(bh.finalEquity) },
      { k: 'Max drawdown', v: '−' + s.maxDrawdownPct.toFixed(2) + '%', cls: '', s: 'BH −' + bhDd.toFixed(2) + '%' },
      { k: 'Win rate', v: s.winRatePct === null ? '—' : s.winRatePct.toFixed(1) + '%', cls: '', s: s.roundTrips + ' round trips' },
      { k: 'Trades', v: String(s.trades), cls: '', s: s.roundTrips + ' buys + sells' },
      { k: 'Price move', v: BS.fmtPct((res.endClose / res.startClose - 1) * 100, true), cls: pctClass(res.endClose - res.startClose), s: fmtPrice(res.startClose, t) + ' → ' + fmtPrice(res.endClose, t) }
    ];
    var statsEl = $('stats');
    statsEl.innerHTML = '';
    stats.forEach(function (st) {
      var card = el('div', 'stat');
      card.appendChild(el('div', 'k', st.k));
      card.appendChild(el('div', 'v ' + st.cls, st.v));
      card.appendChild(el('div', 's', st.s));
      statsEl.appendChild(card);
    });

    var body = $('trades-body');
    body.innerHTML = '';
    var trades = res.strategyTrades;
    if (!trades.length) {
      body.appendChild(el('tr', null)).appendChild(el('td', null, 'No trades in this window.'));
    } else {
      trades.slice(-200).forEach(function (tr) {
        var row = el('tr');
        row.appendChild(el('td', null, BS.fmtDate(tr.t)));
        var side = el('td', tr.type, tr.type === 'buy' ? 'BUY' : 'SELL');
        row.appendChild(side);
        row.appendChild(el('td', null, fmtPrice(tr.price, t)));
        row.appendChild(el('td', null, fmtUnits(tr.units)));
        if (tr.type === 'sell') {
          row.appendChild(el('td', pctClass(tr.pnl), fmtSignedMoney(tr.pnl) + '  (' + BS.fmtPct(tr.ret * 100, true) + ')'));
        } else {
          row.appendChild(el('td', null, '—'));
        }
        body.appendChild(row);
      });
    }
    $('trades-note').textContent = trades.length > 200
      ? 'Showing the most recent 200 of ' + trades.length + ' trades. P&L is net of the 0.1% fee and ' + res.slippagePct.toFixed(1) + '% slippage on both sides.'
      : trades.length + ' trades in this run. P&L is net of the 0.1% fee and ' + res.slippagePct.toFixed(1) + '% slippage on both sides.';
  }

  // --- SVG chart (same as Backtest Studio) -----------------------------------
  function renderChart(res) {
    var W = 900, H = 360, PL = 72, PR = 96, PT = 18, PB = 32;
    var curves = [res.strategyCurve, res.buyAndHoldCurve];
    var min = Infinity, max = -Infinity;
    curves.forEach(function (c) {
      c.forEach(function (p) { if (p.value < min) min = p.value; if (p.value > max) max = p.value; });
    });
    var pad = (max - min) * 0.08 || 1;
    min -= pad; max += pad;
    var n = Math.max(res.strategyCurve.length, res.buyAndHoldCurve.length);
    function X(i) { return PL + (i / (n - 1)) * (W - PL - PR); }
    function Y(v) { return PT + (1 - (v - min) / (max - min)) * (H - PT - PB); }
    function points(curve) {
      return curve.map(function (p, i) { return X(i).toFixed(1) + ',' + Y(p.value).toFixed(1); }).join(' ');
    }
    var svg = [];
    svg.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Equity curve chart">');
    for (var g = 0; g <= 4; g++) {
      var v = min + (max - min) * g / 4;
      var y = Y(v);
      svg.push('<line x1="' + PL + '" y1="' + y.toFixed(1) + '" x2="' + (W - PR) + '" y2="' + y.toFixed(1) + '" stroke="#1d2431" stroke-width="1"/>');
      svg.push('<text x="' + (PL - 8) + '" y="' + (y + 4).toFixed(1) + '" fill="#8b94a5" font-size="12" text-anchor="end" font-family="monospace">$' + Math.round(v).toLocaleString('en-US') + '</text>');
    }
    var y0 = Y(10000);
    svg.push('<line x1="' + PL + '" y1="' + y0.toFixed(1) + '" x2="' + (W - PR) + '" y2="' + y0.toFixed(1) + '" stroke="#3a4356" stroke-width="1" stroke-dasharray="4 4"/>');
    svg.push('<text x="' + (W - PR + 6) + '" y="' + (y0 + 4).toFixed(1) + '" fill="#8b94a5" font-size="11" font-family="monospace">start $10k</text>');
    var first = res.strategyCurve[0], last = res.strategyCurve[res.strategyCurve.length - 1];
    var mid = res.strategyCurve[Math.floor(res.strategyCurve.length / 2)];
    svg.push('<text x="' + PL + '" y="' + (H - 10) + '" fill="#8b94a5" font-size="12" font-family="monospace">' + BS.fmtDate(first.t) + '</text>');
    svg.push('<text x="' + X(Math.floor(n / 2)).toFixed(1) + '" y="' + (H - 10) + '" fill="#8b94a5" font-size="12" text-anchor="middle" font-family="monospace">' + BS.fmtDate(mid.t) + '</text>');
    svg.push('<text x="' + (W - PR) + '" y="' + (H - 10) + '" fill="#8b94a5" font-size="12" text-anchor="end" font-family="monospace">' + BS.fmtDate(last.t) + '</text>');
    svg.push('<polyline points="' + points(res.buyAndHoldCurve) + '" fill="none" stroke="#64748b" stroke-width="2" stroke-dasharray="6 4"/>');
    svg.push('<polyline points="' + points(res.strategyCurve) + '" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linejoin="round"/>');
    var stratEnd = res.strategyCurve[res.strategyCurve.length - 1];
    var bhEnd = res.buyAndHoldCurve[res.buyAndHoldCurve.length - 1];
    var yS = Y(stratEnd.value), yB = Y(bhEnd.value);
    var close = Math.abs(yS - yB) < 18;
    function endDot(curve, color, label, dy) {
      var p = curve[curve.length - 1];
      var x = X(curve.length - 1), y = Y(p.value);
      svg.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4" fill="' + color + '"/>');
      svg.push('<text x="' + (x + 8).toFixed(1) + '" y="' + (y + dy).toFixed(1) + '" fill="' + color + '" font-size="12" font-weight="bold" font-family="monospace">' + label + '</text>');
    }
    endDot(res.strategyCurve, '#22c55e', BS.fmtMoney(res.strategy.finalEquity), close ? -10 : 4);
    endDot(res.buyAndHoldCurve, '#94a3b8', BS.fmtMoney(res.buyAndHold.finalEquity), close ? 16 : 4);
    svg.push('</svg>');
    $('chart').innerHTML = svg.join('');
  }

  // --- Presets ---------------------------------------------------------------
  function renderPresets() {
    var row = $('preset-row');
    row.innerHTML = '';
    PRESETS.forEach(function (p) {
      var token = BUNDLED_CG[p.token];
      var btn = el('button', 'preset-btn');
      btn.textContent = p.label;
      btn.addEventListener('click', function () {
        state.token = token;
        state.strategy = p.strategy;
        state.period = '2Y';
        setActive('strategy-row', 'strategy', p.strategy);
        setActive('period-row', 'period', '2Y');
        renderTokenList();
        ensureData(token).then(function () { run(); loadPools(); });
      });
      row.appendChild(btn);
    });
  }

  function setActive(rowId, attr, value) {
    var btns = $(rowId).querySelectorAll('.pick');
    btns.forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-' + attr) === value);
    });
  }

  function renderHow() {
    var grid = $('how-grid');
    Object.keys(BS.STRATEGIES).forEach(function (id) {
      var s = BS.STRATEGIES[id];
      var card = el('div', 'how-card');
      card.appendChild(el('h3', null, s.name));
      card.appendChild(el('p', null, s.description));
      grid.appendChild(card);
    });
  }

  // --- Wiring ------------------------------------------------------------------
  $('run-btn').addEventListener('click', function () { ensureData(state.token).then(run); });

  $('data-toggle').addEventListener('click', function () {
    state.live = !state.live;
    $('data-toggle').textContent = state.live ? 'Data: Live (CoinGecko)' : 'Data: Bundled (sample)';
    ensureData(state.token).then(run);
  });

  document.querySelectorAll('.token-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.token-tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      state.listTab = tab.getAttribute('data-list');
      renderTokenList();
    });
  });

  $('token-search-btn').addEventListener('click', function () { searchToken(); });
  $('token-search').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchToken(); });

  function searchToken() {
    var q = $('token-search').value.trim().toLowerCase();
    var note = $('token-search-note');
    if (!q) return;
    note.textContent = 'Looking up ' + q + '…';
    state.client.coinDetail(q).then(function (d) {
      var t = {
        kind: 'cg', id: d.id, symbol: (d.symbol || '').toUpperCase(), name: d.name || d.id,
        marketCap: (d.market_data && d.market_data.market_cap && d.market_data.market_cap.usd) || 0,
        athChangePct: (d.market_data && d.market_data.ath_change_percentage && d.market_data.ath_change_percentage.usd) || null,
        mint: (d.platforms && d.platforms.solana) || null,
        file: null
      };
      // No bundled file for an arbitrary search hit: fetch live history,
      // falling back to a clear error if it fails.
      note.textContent = 'Found ' + t.name + ' (' + t.symbol + ') — loading history…';
      state.token = t;
      renderTokenList();
      state.client.history(t.id, 365).then(function (chart) {
        var ds = CG.datasetFromChart(t.id, t.symbol, t.name, chart);
        ds.mint = t.mint;
        state.liveData[t.id] = ds;
        useDataset(ds);
        note.textContent = '';
        run();
        loadPools();
      }).catch(function (e) {
        note.textContent = 'History failed (' + e.message + '). Try a bundled token instead.';
      });
    }).catch(function () {
      note.textContent = 'No CoinGecko token found for "' + q + '". Check the id (e.g. bonk, raydium, jupiter).';
    });
  }

  function bindRow(rowId, attr, key, onChange) {
    $(rowId).querySelectorAll('.pick').forEach(function (b) {
      b.addEventListener('click', function () {
        setActive(rowId, attr, b.getAttribute('data-' + attr));
        state[key] = b.getAttribute('data-' + attr);
        if (key === 'slippage') state.slippage = parseFloat(state.slippage);
        if (onChange) onChange();
        else run();
      });
    });
  }
  bindRow('strategy-row', 'strategy', 'strategy');
  bindRow('period-row', 'period', 'period');
  bindRow('slippage-row', 'slippage', 'slippage');

  // API key (localStorage only, never committed or sent anywhere else).
  var savedKey = null;
  try { savedKey = window.localStorage.getItem('ltb-cg-key') || null; } catch (e) { /* private mode */ }
  if (savedKey) {
    state.apiKey = savedKey;
    $('apikey').value = savedKey;
    $('apikey-note').textContent = 'Key saved in this browser — using the Pro API.';
  }
  $('apikey-save').addEventListener('click', function () {
    var k = $('apikey').value.trim();
    if (!k) { $('apikey-note').textContent = 'Paste a key first.'; return; }
    state.apiKey = k;
    try { window.localStorage.setItem('ltb-cg-key', k); } catch (e) { /* ignore */ }
    makeClient();
    $('apikey-note').textContent = 'Key saved in this browser — using the Pro API. Reload the token lists to use it.';
    loadTokenLists();
  });
  $('apikey-clear').addEventListener('click', function () {
    state.apiKey = null;
    $('apikey').value = '';
    try { window.localStorage.removeItem('ltb-cg-key'); } catch (e) { /* ignore */ }
    makeClient();
    $('apikey-note').textContent = 'Key cleared — back to the free public API.';
  });

  // --- Init --------------------------------------------------------------------
  // Debug hook for verification (read-only state snapshot).
  window.__ltb = {
    getState: function () {
      return {
        token: state.token.id, strategy: state.strategy, period: state.period,
        slippage: state.slippage, live: state.live,
        longtail: state.lists.longtail.length,
        trending: state.lists.trending.length,
        fallen: state.lists.fallen.length,
        pools: state.pools.length, poolsFor: state.poolsFor,
        currentMode: state.current ? state.current.mode : null,
        result: state.result ? { ret: state.result.strategy.totalReturnPct, bh: state.result.buyAndHold.totalReturnPct } : null
      };
    }
  };
  makeClient();
  renderHow();
  renderPresets();
  renderTokenList();
  loadTokenLists();
  // Bundled BONK is the default: a long-tail token that fell ~80%, where
  // the trend strategy lost far less than buy-and-hold.
  loadBundledFile('data/bonk.json').then(function (ds) {
    useDataset(ds);
    run();
    loadPools();
  }).catch(function (e) {
    setStatus('Could not load bundled data: ' + e.message, false);
  });
  // Try live CoinGecko in the background (unless ?data=bundled): if it
  // answers, switch the default token to live data; if not, stay bundled.
  var forceBundled = new URLSearchParams(window.location.search).get('data') === 'bundled';
  if (!forceBundled) {
    fetchLiveCG(BUNDLED_CG.bonk).then(function (live) {
      state.live = true;
      $('data-toggle').textContent = 'Data: Live (CoinGecko)';
      useDataset(live);
      run();
    }).catch(function () { /* stay on bundled — the status line already says so */ });
  }
})();
