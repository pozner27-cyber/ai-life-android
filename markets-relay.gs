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
    else if (p.action === 'ask') out = ask_(String(p.q || '').slice(0, 1500), String(p.lang || 'he'));
    else if (p.action === 'askstatus') out = { configured: !!PropertiesService.getScriptProperties().getProperty('GEMINI_KEY') };
    else if (p.action === 'news') out = news_(String(p.feed || 'breaking'));
    else if (p.action === 'ali') out = aliSearch_(String(p.q || '').slice(0, 100), Number(p.page) || 1, String(p.sort || ''));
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

/**
 * AliExpress product search through the official Affiliate API (AliExpress Portals).
 * The owner stores the keys in Project Settings → Script properties (never in the app):
 *   ALI_APP_KEY, ALI_APP_SECRET, ALI_TRACKING_ID
 */
function aliSearch_(q, page, sort) {
  if (!q) return { products: [] };
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('ALI_APP_KEY'), secret = props.getProperty('ALI_APP_SECRET'), tracking = props.getProperty('ALI_TRACKING_ID');
  if (!key || !secret) return { error: 'ali-not-configured' };
  var cache = CacheService.getScriptCache(), ck = 'ali:' + q.toLowerCase() + ':' + page + ':' + sort;
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var params = {
    app_key: key, method: 'aliexpress.affiliate.product.query', sign_method: 'sha256', timestamp: String(Date.now()),
    keywords: q, page_no: String(page), page_size: '20', target_currency: 'ILS', target_language: 'HE', ship_to_country: 'IL',
    fields: 'product_id,product_title,product_main_image_url,target_sale_price,target_original_price,discount,evaluate_rate,lastest_volume,promotion_link,product_detail_url,shop_name'
  };
  if (tracking) params.tracking_id = tracking;
  if (['SALE_PRICE_ASC', 'SALE_PRICE_DESC', 'LAST_VOLUME_DESC'].indexOf(sort) >= 0) params.sort = sort;
  var keys = Object.keys(params).sort(), base = '';
  keys.forEach(function (k) { base += k + params[k]; });
  var sig = Utilities.computeHmacSha256Signature(base, secret, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('').toUpperCase();
  params.sign = sig;
  var body = Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  var r = UrlFetchApp.fetch('https://api-sg.aliexpress.com/sync', { method: 'post', contentType: 'application/x-www-form-urlencoded;charset=utf-8', payload: body, muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  if (j.error_response) return { error: 'ali-api', detail: (j.error_response.msg || j.error_response.code || '').toString().slice(0, 120) };
  var resp = j.aliexpress_affiliate_product_query_response && j.aliexpress_affiliate_product_query_response.resp_result;
  if (!resp || resp.resp_code !== 200) return { error: 'ali-api', detail: resp ? String(resp.resp_msg).slice(0, 120) : 'no response' };
  var list = (resp.result && resp.result.products && resp.result.products.product) || [];
  var out = { total: resp.result.total_record_count || list.length, products: list.map(function (x) {
    return { id: String(x.product_id), title: x.product_title, image: x.product_main_image_url, price: Number(x.target_sale_price), original: Number(x.target_original_price) || null,
             currency: 'ILS', discount: x.discount || null, rating: x.evaluate_rate || null, sold: x.lastest_volume || 0, shop: x.shop_name || null,
             url: x.promotion_link || x.product_detail_url };
  }) };
  cache.put(ck, JSON.stringify(out), 1800);
  return out;
}

// ---- ynet news (public RSS feeds) ----
var NEWS_FEEDS = { breaking: '1854', news: '2', sport: '3', economy: '6', digital: '544', culture: '538' };
function news_(feed) {
  var id = NEWS_FEEDS[feed] || NEWS_FEEDS.breaking;
  var cache = CacheService.getScriptCache(), ck = 'news:' + id;
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var r = UrlFetchApp.fetch('https://www.ynet.co.il/Integration/StoryRss' + id + '.xml', { headers: UA, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'news-http-' + r.getResponseCode() };
  var root = XmlService.parse(r.getContentText()).getRootElement();
  var items = root.getChild('channel').getChildren('item').slice(0, 30).map(function (it) {
    var desc = String(it.getChildText('description') || '');
    var img = (desc.match(/<img[^>]+src=['"]([^'"]+)['"]/i) || [])[1] || '';
    var text = desc.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    var ts = Date.parse(it.getChildText('pubDate') || '');
    return { title: String(it.getChildText('title') || '').trim(), link: String(it.getChildText('link') || '').trim().replace(/^http:/, 'https:'),
             text: text, image: img, time: isNaN(ts) ? null : ts };
  }).filter(function (x) { return x.title && /^https:\/\/(www\.)?ynet\.co\.il\//.test(x.link); });
  var out = { feed: feed, source: 'ynet', items: items, fetched: Date.now() };
  cache.put(ck, JSON.stringify(out), 180);
  return out;
}

// ---- Gemini answers grounded with Google Search (free Google AI Studio key in Script properties: GEMINI_KEY) ----
var ASK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
function ask_(q, lang) {
  if (!q) return { error: 'empty' };
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) return { error: 'ask-not-configured' };
  var he = lang !== 'en';
  var cache = CacheService.getScriptCache();
  var ck = 'ask:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, lang + '|' + q, Utilities.Charset.UTF_8));
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd HH:mm');
  var sys = he
    ? 'אתה העוזר של האפליקציה AI LIFE. ענה בעברית, בצורה מדויקת, ברורה ותמציתית (עד כ-200 מילים אלא אם ביקשו יותר). השתמש בחיפוש Google לכל עובדה עדכנית או ספציפית. אל תמציא עובדות; אם אינך בטוח, אמור זאת. אל תשתמש בכוכביות או בעיצוב Markdown כבד; רשימות קצרות עם מקפים מותרות. התאריך והשעה עכשיו בישראל: ' + today + '.'
    : 'You are the assistant of the AI LIFE app. Answer in English, accurately, clearly and concisely (about 200 words unless asked for more). Use Google Search for any current or specific fact. Never invent facts; say so if unsure. Avoid heavy Markdown; short dash lists are fine. Current date and time in Israel: ' + today + '.';
  var lastErr = '';
  for (var i = 0; i < ASK_MODELS.length * 2; i++) {
    var model = ASK_MODELS[i % ASK_MODELS.length];
    var grounded = i < ASK_MODELS.length; // first try every model with Google Search, then without
    var body = { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: q }] }],
                 generationConfig: { temperature: 0.3, maxOutputTokens: 1200 } };
    if (grounded) body.tools = [{ google_search: {} }];
    var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true,
      headers: { 'x-goog-api-key': key } });
    var code = r.getResponseCode();
    if (code !== 200) { lastErr = code + ' ' + r.getContentText().slice(0, 200); continue; }
    var j = JSON.parse(r.getContentText());
    var c = (j.candidates || [])[0];
    var text = c && c.content && c.content.parts ? c.content.parts.map(function (x) { return x.text || ''; }).join('').trim() : '';
    if (!text) { lastErr = 'empty-answer'; continue; }
    var gm = c.groundingMetadata || {};
    var seen = {};
    var sources = (gm.groundingChunks || []).map(function (ch) { return ch.web; }).filter(function (w) {
      if (!w || !w.uri || seen[w.title]) return false; seen[w.title] = 1; return true;
    }).slice(0, 6).map(function (w) { return { title: w.title || '', url: w.uri }; });
    var out = { answer: text, model: model, grounded: grounded && !!gm.groundingChunks, sources: sources,
                queries: gm.webSearchQueries || [], at: Date.now() };
    cache.put(ck, JSON.stringify(out), 600);
    return out;
  }
  return { error: /\b429\b/.test(lastErr) ? 'ask-quota' : /\b40[03]\b/.test(lastErr) ? 'ask-key' : 'ask-failed', detail: lastErr };
}
