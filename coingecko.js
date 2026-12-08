/**
 * Long Tail Backtester — CoinGecko + GeckoTerminal client.
 *
 * Free public endpoints (no key needed for development):
 *  - CoinGecko public API: https://api.coingecko.com/api/v3
 *    (rate-limited, ~10-30 calls/min)
 *  - GeckoTerminal (onchain): https://api.geckoterminal.com/api/v2
 *    (free, no key)
 * With an Analyst key, CoinGecko calls go to the Pro API
 * (https://pro-api.coingecko.com/api/v3) with the x-cg-pro-api-key header.
 *
 * The market_chart endpoint returns daily closes only (no OHLC). Daily bars
 * are derived as: open = previous close, high = max(close, prev close),
 * low = min(close, prev close), close = price. This is stated in the app.
 *
 * UMD: same code in the browser (window.LongTailCG) and in Node, so the
 * test suite checks the parsing/conversion without network calls.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LongTailCG = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CG_FREE = 'https://api.coingecko.com/api/v3';
  var CG_PRO = 'https://pro-api.coingecko.com/api/v3';
  var GT = 'https://api.geckoterminal.com/api/v2';

  var STABLE_IDS = {
    tether: true, 'usd-coin': true, dai: true, 'first-digital-usd': true,
    'paypal-usd': true, 'usd1-wlfi': true, 'ethena-usde': true,
    'usds': true, 'frax': true, 'true-usd': true, 'pax-dollar': true,
    'gemini-dollar': true, 'liquity-usd': true, 'blast-usd': true
  };
  var STABLE_SYMBOLS = { usdt: true, usdc: true, dai: true, fdusd: true, pyusd: true, usde: true, usds: true, frax: true, tusd: true, usdp: true, gusd: true, lusd: true, usd1: true };

  // Convert a CoinGecko market_chart prices array [[ms, price], ...]
  // (ascending time) into daily bars {t (seconds), open, high, low, close}.
  // First bar: open = high = low = close = first price.
  function pricesToBars(prices) {
    var bars = [];
    for (var i = 0; i < prices.length; i++) {
      var t = Math.floor(prices[i][0] / 1000);
      var close = prices[i][1];
      if (i === 0) {
        bars.push({ t: t, open: close, high: close, low: close, close: close });
      } else {
        var prev = prices[i - 1][1];
        bars.push({
          t: t,
          open: prev,
          high: Math.max(prev, close),
          low: Math.min(prev, close),
          close: close
        });
      }
    }
    return bars;
  }

  // Parse a /coins/markets list into token entries. Keeps the fields the
  // app needs and drops the rest.
  function parseMarkets(coins) {
    return (coins || []).filter(function (c) { return c && c.id; }).map(function (c) {
      return {
        id: c.id,
        symbol: (c.symbol || '').toUpperCase(),
        name: c.name || c.id,
        price: c.current_price,
        marketCap: c.market_cap || 0,
        marketCapRank: c.market_cap_rank || null,
        volume24h: c.total_volume || 0,
        change24h: c.price_change_percentage_24h || 0,
        athChangePct: (c.ath_change_percentage !== undefined && c.ath_change_percentage !== null) ? c.ath_change_percentage : null,
        image: c.image || null
      };
    });
  }

  function isStablecoin(t) {
    return !!STABLE_IDS[t.id] || !!STABLE_SYMBOLS[(t.symbol || '').toLowerCase()];
  }

  // The long tail: market cap $100K-$100M, no stablecoins.
  function longTail(coins) {
    return parseMarkets(coins).filter(function (t) {
      return t.marketCap >= 100000 && t.marketCap <= 100000000 && !isStablecoin(t);
    });
  }

  // Fallen stars: down more than 80% from all-time high (no survivorship bias).
  function fallenStars(coins) {
    return parseMarkets(coins).filter(function (t) {
      return t.athChangePct !== null && t.athChangePct <= -80 && !isStablecoin(t);
    });
  }

  // Parse a GeckoTerminal /networks/{n}/tokens/{mint}/pools response.
  function parsePools(resp) {
    var out = [];
    (resp && resp.data || []).forEach(function (p) {
      var a = p.attributes || {};
      var dex = (p.relationships && p.relationships.dex && p.relationships.dex.data && p.relationships.dex.data.id) || '';
      out.push({
        address: a.address || '',
        name: a.name || '',
        dex: dex,
        liquidityUsd: parseFloat(a.reserve_in_usd) || 0,
        volume24h: parseFloat((a.volume_usd && a.volume_usd.h24) || 0) || 0,
        fdvUsd: parseFloat(a.fdv_usd) || 0,
        createdAt: a.pool_created_at || null
      });
    });
    return out;
  }

  // Parse a GeckoTerminal OHLCV response. The list is newest-first;
  // reverse it to ascending time and map to bars.
  // Each row: [timestamp, open, high, low, close, volume].
  function parsePoolOhlcv(resp) {
    var list = (resp && resp.data && resp.data.attributes && resp.data.attributes.ohlcv_list) || [];
    return list.slice().reverse().map(function (r) {
      return { t: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] };
    });
  }

  // Parse a /search/trending response into coin entries (id/symbol/name).
  function parseTrending(resp) {
    var out = [];
    var coins = (resp && resp.coins) || [];
    coins.forEach(function (c) {
      var item = c.item || {};
      if (item.id) out.push({ id: item.id, symbol: (item.symbol || '').toUpperCase(), name: item.name || item.id });
    });
    return out;
  }

  // Build a dataset object in the app's format from a market_chart response.
  function datasetFromChart(coinId, symbol, name, chart, source) {
    var bars = pricesToBars(chart.prices || []);
    if (!bars.length) throw new Error('no price history for ' + coinId);
    return {
      id: coinId,
      symbol: symbol,
      name: name,
      pair: symbol + '/USD',
      source: source || 'CoinGecko API — /coins/' + coinId + '/market_chart (daily closes, 365d)',
      fetched: new Date().toISOString(),
      start: fmtDate(bars[0].t),
      end: fmtDate(bars[bars.length - 1].t),
      bars: bars,
      mode: 'live',
      derivedBars: true
    };
  }

  function fmtDate(ts) {
    return new Date(ts * 1000).toISOString().slice(0, 10);
  }

  // --- HTTP client (browser fetch; in Node, callers pass their own fetch) ---
  function createClient(opts) {
    opts = opts || {};
    var apiKey = opts.apiKey || null;
    var fetchFn = opts.fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    var base = apiKey ? CG_PRO : CG_FREE;

    function headers() {
      var h = { 'Accept': 'application/json' };
      if (apiKey) h['x-cg-pro-api-key'] = apiKey;
      return h;
    }

    function get(path, params) {
      if (!fetchFn) return Promise.reject(new Error('no fetch available'));
      var url = base + path;
      if (params) {
        var q = Object.keys(params).map(function (k) {
          return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
        }).join('&');
        if (q) url += '?' + q;
      }
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;
      var init = { headers: headers() };
      if (ctrl) init.signal = ctrl.signal;
      return fetchFn(url, init).then(function (r) {
        if (timer) clearTimeout(timer);
        if (r.status === 429) throw new Error('rate limited (429) — CoinGecko free tier allows ~10-30 calls/min; wait a minute or add an Analyst key');
        if (!r.ok) throw new Error('CoinGecko HTTP ' + r.status);
        return r.json();
      }).catch(function (e) {
        if (timer) clearTimeout(timer);
        throw e;
      });
    }

    function getGT(path) {
      if (!fetchFn) return Promise.reject(new Error('no fetch available'));
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;
      var init = { headers: { 'Accept': 'application/json' } };
      if (ctrl) init.signal = ctrl.signal;
      return fetchFn(GT + path, init).then(function (r) {
        if (timer) clearTimeout(timer);
        if (!r.ok) throw new Error('GeckoTerminal HTTP ' + r.status);
        return r.json();
      }).catch(function (e) {
        if (timer) clearTimeout(timer);
        throw e;
      });
    }

    return {
      apiKey: !!apiKey,
      base: base,
      // Solana ecosystem tokens, top 250 by market cap.
      solanaMarkets: function () {
        return get('/coins/markets', {
          vs_currency: 'usd', category: 'solana-ecosystem',
          order: 'market_cap_desc', per_page: 250, page: 1, sparkline: false
        }).then(parseMarkets);
      },
      trending: function () {
        return get('/search/trending').then(parseTrending);
      },
      coinDetail: function (id) {
        return get('/coins/' + encodeURIComponent(id), {
          localization: false, tickers: false, market_data: true,
          community_data: false, developer_data: false, sparkline: false
        });
      },
      history: function (id, days) {
        return get('/coins/' + encodeURIComponent(id) + '/market_chart', {
          vs_currency: 'usd', days: days || 365, interval: 'daily'
        });
      },
      tokenPools: function (mint) {
        return getGT('/networks/solana/tokens/' + encodeURIComponent(mint) + '/pools?page=1').then(parsePools);
      },
      trendingPools: function () {
        return getGT('/networks/solana/trending_pools').then(parsePools);
      },
      poolOhlcv: function (poolAddress, days) {
        return getGT('/networks/solana/pools/' + encodeURIComponent(poolAddress) + '/ohlcv/day?aggregate=1&limit=' + (days || 30)).then(parsePoolOhlcv);
      }
    };
  }

  return {
    CG_FREE: CG_FREE,
    CG_PRO: CG_PRO,
    GT: GT,
    pricesToBars: pricesToBars,
    parseMarkets: parseMarkets,
    longTail: longTail,
    fallenStars: fallenStars,
    isStablecoin: isStablecoin,
    parsePools: parsePools,
    parsePoolOhlcv: parsePoolOhlcv,
    parseTrending: parseTrending,
    datasetFromChart: datasetFromChart,
    fmtDate: fmtDate,
    createClient: createClient
  };
});
