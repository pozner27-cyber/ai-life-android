/**
 * AI LIFE — free market-data relay (Google Apps Script, runs in the owner's Google account).
 * Reads public Yahoo Finance quotes/search and returns compact JSON the AI LIFE app can read.
 * Read-only, no user data, results cached for 60 seconds.
 */
var UA = { 'User-Agent': 'Mozilla/5.0 (AI LIFE market relay)' };

function doGet(e) {
  var p = (e && e.parameter) || {};
  var out;
  try {
    if (p.action === 'search') out = search_(String(p.q || '').slice(0, 60));
    else out = quotes_(String(p.symbols || ''), String(p.range || '1mo'));
  } catch (err) {
    out = { error: String(err).slice(0, 200) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function quotes_(symbolsParam, range) {
  if (['1d', '5d', '1mo', '6mo', '1y'].indexOf(range) < 0) range = '1mo';
  var symbols = symbolsParam.split(',').map(function (s) { return s.trim().toUpperCase(); })
    .filter(function (s) { return /^[A-Z0-9.^=\-]{1,20}$/.test(s); }).slice(0, 25);
  var cache = CacheService.getScriptCache();
  var result = {}, missing = [];
  symbols.forEach(function (s) {
    var hit = cache.get('q:' + range + ':' + s);
    if (hit) result[s] = JSON.parse(hit); else missing.push(s);
  });
  if (missing.length) {
    var interval = range === '1d' ? '5m' : range === '5d' ? '30m' : '1d';
    var reqs = missing.map(function (s) {
      return { url: 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(s) + '?range=' + range + '&interval=' + interval,
               headers: UA, muteHttpExceptions: true };
    });
    var resps = UrlFetchApp.fetchAll(reqs);
    resps.forEach(function (r, i) {
      var s = missing[i], q;
      try {
        var j = JSON.parse(r.getContentText());
        var c = j.chart && j.chart.result && j.chart.result[0];
        if (!c) { q = { error: 'not-found' }; }
        else {
          var m = c.meta, closes = (c.indicators.quote[0].close || []), times = c.timestamp || [];
          var series = [];
          for (var k = 0; k < closes.length; k++) if (closes[k] != null) series.push([times[k], Math.round(closes[k] * 10000) / 10000]);
          var prev = m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose;
          if (range !== '1d' && series.length > 1) prev = series[series.length - 2][1];
          q = { symbol: m.symbol, name: m.longName || m.shortName || m.symbol, currency: m.currency, exchange: m.fullExchangeName || m.exchangeName,
                price: m.regularMarketPrice, prevClose: prev, time: m.regularMarketTime, state: m.marketState || null, series: series.slice(-120) };
        }
      } catch (err) { q = { error: 'bad-response' }; }
      result[s] = q;
      if (!q.error) cache.put('q:' + range + ':' + s, JSON.stringify(q), 60);
    });
  }
  return { quotes: result, fetchedAt: Date.now() };
}

function search_(q) {
  if (!q) return { results: [] };
  var cache = CacheService.getScriptCache(), key = 's:' + q.toLowerCase();
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var r = UrlFetchApp.fetch('https://query1.finance.yahoo.com/v1/finance/search?q=' + encodeURIComponent(q) + '&quotesCount=10&newsCount=0', { headers: UA, muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  var out = { results: (j.quotes || []).filter(function (x) { return x.symbol && (x.quoteType === 'EQUITY' || x.quoteType === 'ETF' || x.quoteType === 'INDEX' || x.quoteType === 'MUTUALFUND'); })
    .map(function (x) { return { symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exchange: x.exchDisp || x.exchange, type: x.quoteType }; }) };
  cache.put(key, JSON.stringify(out), 3600);
  return out;
}
