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
    else if (p.action === 'models') out = models_();
    else if (p.action === 'askstatus') out = { configured: !!PropertiesService.getScriptProperties().getProperty('GEMINI_KEY') };
    else if (p.action === 'news') out = news_(String(p.feed || 'breaking'));
    else if (p.action === 'alerts') out = alerts_();
    else if (p.action === 'plan') out = plan_(String(p.q || '').slice(0, 1500), String(p.lang || 'he'));
    else if (p.action === 'crew') out = agent_('crew', String(p.q || '').slice(0, 3000), String(p.lang || 'he'));
    else if (p.action === 'aliitem') out = aliItem_(String(p.ids || '').slice(0, 200));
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
  // AliExpress search only understands English: translate a Hebrew query first (free, built into Apps Script).
  var asked = q, searched = q;
  if (/[\u0590-\u05FF]/.test(q)) {
    try { searched = LanguageApp.translate(q, 'iw', 'en') || q; } catch (e) { searched = q; }
    q = searched;
  }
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
  var out = { searched: searched, asked: asked, total: resp.result.total_record_count || list.length, products: list.map(function (x) {
    return { id: String(x.product_id), title: x.product_title, image: x.product_main_image_url, price: Number(x.target_sale_price), original: Number(x.target_original_price) || null,
             currency: 'ILS', discount: x.discount || null, rating: x.evaluate_rate || null, sold: x.lastest_volume || 0, shop: x.shop_name || null,
             url: x.promotion_link || x.product_detail_url };
  }) };
  cache.put(ck, JSON.stringify(out), 1800);
  return out;
}

// One or more specific AliExpress products by id (for price tracking): current price, title, link.
function aliItem_(ids) {
  ids = ids.split(',').map(function (x) { return x.replace(/\D/g, ''); }).filter(String).slice(0, 10).join(',');
  if (!ids) return { products: [] };
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('ALI_APP_KEY'), secret = props.getProperty('ALI_APP_SECRET'), tracking = props.getProperty('ALI_TRACKING_ID');
  if (!key || !secret) return { error: 'ali-not-configured' };
  var cache = CacheService.getScriptCache(), ck = 'aliitem:' + ids;
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var params = {
    app_key: key, method: 'aliexpress.affiliate.productdetail.get', sign_method: 'sha256', timestamp: String(Date.now()),
    product_ids: ids, target_currency: 'ILS', target_language: 'HE', country: 'IL',
    fields: 'product_id,product_title,product_main_image_url,target_sale_price,target_original_price,discount,evaluate_rate,lastest_volume,promotion_link,product_detail_url,shop_name'
  };
  if (tracking) params.tracking_id = tracking;
  var keys = Object.keys(params).sort(), base = '';
  keys.forEach(function (k) { base += k + params[k]; });
  params.sign = Utilities.computeHmacSha256Signature(base, secret, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('').toUpperCase();
  var body = Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  var r = UrlFetchApp.fetch('https://api-sg.aliexpress.com/sync', { method: 'post', contentType: 'application/x-www-form-urlencoded;charset=utf-8', payload: body, muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  if (j.error_response) return { error: 'ali-api', detail: (j.error_response.msg || j.error_response.code || '').toString().slice(0, 120) };
  var resp = j.aliexpress_affiliate_productdetail_get_response && j.aliexpress_affiliate_productdetail_get_response.resp_result;
  if (!resp || resp.resp_code !== 200) return { error: 'ali-api', detail: resp ? String(resp.resp_msg).slice(0, 120) : 'no response' };
  var list = (resp.result && resp.result.products && resp.result.products.product) || [];
  var out = { products: list.map(function (x) {
    return { id: String(x.product_id), title: x.product_title, image: x.product_main_image_url, price: Number(x.target_sale_price), original: Number(x.target_original_price) || null,
             currency: 'ILS', discount: x.discount || null, rating: x.evaluate_rate || null, sold: x.lastest_volume || 0, shop: x.shop_name || null,
             url: x.promotion_link || x.product_detail_url };
  }) };
  cache.put(ck, JSON.stringify(out), 1200);
  return out;
}

// ---- news: ynet (Yedioth) RSS, Israel Hayom RSS, Hamal flashes ----
var NEWS_FEEDS = { breaking: '1854', news: '2', sport: '3', economy: '6', digital: '544', culture: '538' };
function news_(feed) {
  if (feed === 'hamal') return cached_('news:hamal', 120, hamal_);
  if (feed === 'israelhayom') return cached_('news:ih', 180, function () {
    var direct = rss_('https://www.israelhayom.co.il/rss.xml', /^https:\/\/(www\.)?israelhayom\.co\.il\//, 'israelhayom', feed);
    if (!direct.error && direct.items.length) return direct;
    // israelhayom.co.il refuses Google's servers: use Google News' list of its newest articles instead
    var g = rss_('https://news.google.com/rss/search?q=site:israelhayom.co.il+when:1d&hl=he&gl=IL&ceid=IL:he', /^https:\/\/news\.google\.com\//, 'israelhayom', feed);
    if (g.items) g.items.forEach(function (x) { x.title = x.title.replace(/\s+-\s+ישראל היום\s*$/, ''); x.text = ''; });
    if (g.items) g.items.sort(function (a, b) { return (b.time || 0) - (a.time || 0); });
    return g;
  });
  var id = NEWS_FEEDS[feed] || NEWS_FEEDS.breaking;
  return cached_('news:' + id, 180, function () {
    return rss_('https://www.ynet.co.il/Integration/StoryRss' + id + '.xml', /^https:\/\/(www\.)?ynet\.co\.il\//, 'ynet', feed);
  });
}
function cached_(key, secs, make) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var out = make();
  if (out && !out.error) { try { cache.put(key, JSON.stringify(out), secs); } catch (e) { /* too big to cache */ } }
  return out;
}
function rss_(url, allow, source, feed) {
  var r = UrlFetchApp.fetch(url, { headers: UA, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'news-http-' + r.getResponseCode() };
  var root = XmlService.parse(r.getContentText()).getRootElement();
  var media = XmlService.getNamespace('http://search.yahoo.com/mrss/');
  var items = root.getChild('channel').getChildren('item').slice(0, 30).map(function (it) {
    var desc = String(it.getChildText('description') || '');
    var enc = it.getChild('enclosure'), mc = it.getChild('content', media) || it.getChild('thumbnail', media);
    var img = (desc.match(/<img[^>]+src=['"]([^'"]+)['"]/i) || [])[1] || (enc && enc.getAttribute('url') ? enc.getAttribute('url').getValue() : '') || (mc && mc.getAttribute('url') ? mc.getAttribute('url').getValue() : '');
    var text = desc.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    var ts = Date.parse(it.getChildText('pubDate') || '');
    return { title: String(it.getChildText('title') || '').trim(), link: String(it.getChildText('link') || '').trim().replace(/^http:/, 'https:'),
             text: text, image: img, time: isNaN(ts) ? null : ts, source: source };
  }).filter(function (x) { return x.title && allow.test(x.link); });
  return { feed: feed, source: source, items: items, fetched: Date.now() };
}
/** Hamal (hamal.co.il) has no RSS: read the flashes from the data its own front page carries. */
function hamal_() {
  var r = UrlFetchApp.fetch('https://hamal.co.il/main', { headers: UA, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'news-http-' + r.getResponseCode() };
  var m = r.getContentText().match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { error: 'news-format' };
  var list = ((((JSON.parse(m[1]) || {}).props || {}).pageProps || {}).items) || [];
  var items = list.filter(function (x) { return x && x.active !== false && x.metaData && x.metaData.slug; }).slice(0, 30).map(function (x) {
    var body = x.body || [], title = '', text = '', img = '';
    body.forEach(function (b) {
      if (b.type === 'title' && !title) title = String(b.value || '');
      else if (b.type === 'text' && !text) text = String(b.value || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
      else if (!img && b.value) {
        if (b.type === 'picture') img = typeof b.value === 'string' ? b.value : (b.value.url || b.value.src || '');
        if (b.type === 'video') img = b.value.previewUrl || '';
      }
    });
    var ts = x.publishedAt || Date.parse(x.createdAt || '');
    return { title: title.trim(), link: 'https://hamal.co.il/main/' + encodeURIComponent(x.metaData.slug), text: text, image: /^https:/.test(img) ? img : '', time: ts || null, source: 'hamal' };
  }).filter(function (x) { return x.title; });
  return { feed: 'hamal', source: 'hamal', items: items, fetched: Date.now() };
}

// ---- Red alerts: Tzeva Adom's public feeds (the Home Front Command's own feed only answers Israeli addresses) ----
function alerts_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('alerts');
  if (hit) return JSON.parse(hit);
  var reqs = [
    { url: 'https://api.tzevaadom.co.il/notifications', headers: UA, muteHttpExceptions: true },
    { url: 'https://api.tzevaadom.co.il/alerts-history', headers: UA, muteHttpExceptions: true },
  ];
  var rs = UrlFetchApp.fetchAll(reqs);
  var now = [], hist = [];
  try { if (rs[0].getResponseCode() === 200) now = JSON.parse(rs[0].getContentText() || '[]') || []; } catch (e) { now = []; }
  try { if (rs[1].getResponseCode() === 200) hist = JSON.parse(rs[1].getContentText() || '[]') || []; } catch (e) { hist = []; }
  if (rs[1].getResponseCode() !== 200 && rs[0].getResponseCode() !== 200) return { error: 'alerts-http-' + rs[1].getResponseCode() };
  var out = { now: now, history: hist.slice(0, 50), fetched: Date.now() };
  try { cache.put('alerts', JSON.stringify(out), 10); } catch (e) { /* too big */ }
  return out;
}

// ---- AI answers: Gemini (free Google AI Studio key in Script properties: GEMINI_KEY) ----
// Google Search grounding isn't included in the free tier, so the relay gathers free sources itself
// (Wikipedia he/en, DuckDuckGo, ynet headlines for news questions) and Gemini answers from them.
var ASK_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite'];

function gemini_(model, body, key) {
  var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true,
    headers: { 'x-goog-api-key': key } });
  return { code: r.getResponseCode(), json: r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null, text: r.getContentText().slice(0, 300) };
}

function fetchJson_(url) {
  try {
    var r = UrlFetchApp.fetch(url, { headers: UA, muteHttpExceptions: true });
    return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null;
  } catch (e) { return null; }
}

/** Top Wikipedia articles (intro text) for the question, in one language. */
function wiki_(q, wl) {
  var s = fetchJson_('https://' + wl + '.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&format=json&srsearch=' + encodeURIComponent(q));
  var hits = (s && s.query && s.query.search) || [];
  if (!hits.length) return [];
  var titles = hits.map(function (h) { return h.title; }).join('|');
  var x = fetchJson_('https://' + wl + '.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exchars=1800&redirects=1&format=json&titles=' + encodeURIComponent(titles));
  var pages = (x && x.query && x.query.pages) || {};
  return Object.keys(pages).map(function (k) { return pages[k]; }).filter(function (p) { return p.extract; }).map(function (p) {
    return { title: p.title + ' – ' + (wl === 'he' ? 'ויקיפדיה' : 'Wikipedia'), url: 'https://' + wl + '.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')), text: p.extract };
  });
}

function gather_(q, he) {
  var docs = [];
  docs = docs.concat(wiki_(q, he ? 'he' : 'en'));
  docs = docs.concat(wiki_(q, he ? 'en' : 'he').slice(0, 2));
  var d = fetchJson_('https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&q=' + encodeURIComponent(q));
  if (d && d.AbstractText) docs.push({ title: (d.Heading || q) + ' – ' + (d.AbstractSource || 'DuckDuckGo'), url: d.AbstractURL || 'https://duckduckgo.com', text: d.AbstractText });
  if (/היום|אתמול|השבוע|עכשיו|חדשות|מבזק|קרה|הודיע|נבחר|מלחמה|בחירות|today|yesterday|this week|news|latest|current|announced|happened/i.test(q)) {
    try {
      var n = news_('breaking');
      if (n && n.items && n.items.length) docs.push({ title: 'מבזקי ynet', url: 'https://www.ynet.co.il/news/category/184',
        text: 'כותרות המבזקים האחרונים מ-ynet (חדשות אמיתיות ועדכניות, עם שעת פרסום):\n' + n.items.slice(0, 25).map(function (i) {
          return '- ' + (i.time ? Utilities.formatDate(new Date(i.time), 'Asia/Jerusalem', 'dd/MM HH:mm') + ' ' : '') + i.title; }).join('\n') });
    } catch (e) { /* optional */ }
  }
  return docs;
}

function ask_(q, lang) {
  if (!q) return { error: 'empty' };
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) return { error: 'ask-not-configured' };
  var he = lang !== 'en';
  var cache = CacheService.getScriptCache();
  var ck = 'ask5:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, lang + '|' + q, Utilities.Charset.UTF_8));
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd HH:mm');
  var docs = gather_(q, he);
  var ctx = docs.map(function (d, i) { return '[' + (i + 1) + '] ' + d.title + '\n' + d.text; }).join('\n\n').slice(0, 12000);
  var sys = he
    ? 'אתה העוזר של האפליקציה AI LIFE. ענה בעברית, בצורה מדויקת, ברורה ותמציתית (עד כ-200 מילים אלא אם ביקשו יותר). ' +
      'מצורפים מקורות שנמצאו בחיפוש; חלקם עשויים להיות לא רלוונטיים – התעלם מהם. השתמש במקורות לעובדות ספציפיות, ולשאלות כלליות (הסברים, איך עושים, עצות) השתמש גם בידע הכללי שלך כדי לתת תשובה מלאה ומועילה. ' +
      'אל תמציא עובדות, מספרים או אירועים. אם השאלה דורשת מידע עדכני (מזג אוויר, מחירים, חדשות, תוצאות) שאינו במקורות, אמור במפורש שאין לך מידע עדכני. אל תפתח במילים "על פי המקורות". ' +
      'בשורה האחרונה כתוב בדיוק: SOURCES: ואחריו מספרי המקורות שבאמת השתמשת בהם, מופרדים בפסיקים (או SOURCES: none). ' +
      'אל תשתמש בכוכביות או ב-Markdown כבד; רשימות קצרות עם מקפים מותרות. התאריך והשעה עכשיו בישראל: ' + today + '.'
    : 'You are the assistant of the AI LIFE app. Answer in English, accurately, clearly and concisely (about 200 words unless asked for more). ' +
      'Search results are attached; some may be irrelevant - ignore those. Use them for specific facts, and for general questions (explanations, how-to, advice) also use your general knowledge to give a complete, useful answer. ' +
      'Never invent facts, numbers or events. If the question needs current data (weather, prices, news, results) that is not in the sources, say clearly that you do not have current information. Do not start with "According to the sources". ' +
      'On the last line write exactly: SOURCES: followed by the numbers of the sources you actually used, comma-separated (or SOURCES: none). ' +
      'Avoid heavy Markdown; short dash lists are fine. Current date and time in Israel: ' + today + '.';
  var user = ctx ? (he ? 'מקורות:\n' : 'Sources:\n') + ctx + '\n\n' + (he ? 'השאלה: ' : 'Question: ') + q : q;
  var lastErr = '', tried = [];
  // 1) Gemini with Google Search (works only if the project ever gets grounding quota)
  var g = gemini_(ASK_MODELS[0], { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: q }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.3, maxOutputTokens: 1200 } }, key);
  var used = null, grounded = false, model = ASK_MODELS[0];
  if (g.code === 200) { used = g.json; grounded = true; } else tried.push(model + '+search: ' + g.code);
  // 2) Gemini with the sources gathered above
  for (var i = 0; !used && i < ASK_MODELS.length; i++) {
    model = ASK_MODELS[i];
    var r = gemini_(model, { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 1200 } }, key);
    if (r.code === 200) used = r.json; else { lastErr = r.code + ' ' + r.text; tried.push(model + ': ' + r.code); }
  }
  if (!used) return { error: /^429/.test(lastErr) ? 'ask-quota' : /^40[03]/.test(lastErr) ? 'ask-key' : 'ask-failed', tried: tried };
  var c = (used.candidates || [])[0];
  var text = c && c.content && c.content.parts ? c.content.parts.map(function (x) { return x.text || ''; }).join('').trim() : '';
  if (!text) return { error: 'ask-failed', tried: tried.concat(['empty']) };
  var sources;
  if (grounded) {
    var gm = c.groundingMetadata || {}, seen = {};
    sources = (gm.groundingChunks || []).map(function (ch) { return ch.web; }).filter(function (w) {
      if (!w || !w.uri || seen[w.title]) return false; seen[w.title] = 1; return true;
    }).slice(0, 6).map(function (w) { return { title: w.title || '', url: w.uri }; });
  } else {
    var m = text.match(/\n?\s*SOURCES:\s*([^\n]*)\s*$/i);
    var picked = [];
    if (m) {
      text = text.slice(0, m.index).trim();
      picked = (m[1].match(/\d+/g) || []).map(Number).filter(function (n) { return n >= 1 && n <= docs.length; });
    }
    sources = picked.filter(function (n, i, a) { return a.indexOf(n) === i; }).slice(0, 6).map(function (n) { return { title: docs[n - 1].title, url: docs[n - 1].url }; });
  }
  var out = { answer: text, model: model, grounded: grounded, basis: grounded ? 'google' : (docs.length ? 'sources' : 'model'), sources: sources, at: Date.now(), tried: tried };
  cache.put(ck, JSON.stringify(out), 600);
  return out;
}

// ---- The AI agent's planner (Gemini): free text → the app's actions as JSON. Same text as PLAN_SYSTEM in src/lib/ai-plan.ts ----
var PLAN_SYSTEM = "You are the planner of AI LIFE, a personal assistant app in Israel. Turn the user's request (Hebrew or English) into actions.\nReply with JSON only: {\"steps\":[{\"tool\":\"<name>\",\"args\":{...}}],\"say\":\"<short reply in the user's language, only if no tool fits>\"}.\nUse as few steps as needed, in order. Dates/times: ISO \"YYYY-MM-DDTHH:MM\" in Israel time, relative to NOW below.\nTools:\n- weather {place?, day?: 0 today..6}  (no place = user's location)\n- currency {code: \"USD\"|\"EUR\"|\"GBP\"|..., amount?, to?: \"ILS\"}\n- markets {kind: \"stock\"|\"crypto\", query}  e.g. \"Apple\", \"bitcoin\", \"TA-35\"\n- news {}  latest headlines\n- info {query}  facts / web search\n- write {prompt}  write, translate, summarize, brainstorm, explain at length\n- music {query}  find/play songs\n- product {query, maxPrice?}  shopping / prices\n- realestate {city, mode: \"rent\"|\"sale\", minRooms?, maxRooms?, maxPrice?}\n- insurance {kind: \"car\"|\"home\"|\"health\"}\n- travel {destination, kind?: \"flights\"|\"hotels\"}\n- reminder {text, at?: ISO, repeat?: \"none\"|\"daily\"|\"weekly\"}\n- event {title, start: ISO, allDay?: bool}   add to calendar\n- calendar {days?}   show upcoming events\n- mail {query?}      show unread / search mail\n- listadd {items: [..]}  shopping list; listshow {}\n- note {text}\n- whatsapp {to?, text}\n- navigate {query}  directions to a place\n- shabbat {}  candle lighting times; alerts {}  Red Alert / Home Front\n- watch {step: <one step above>, frequency: \"hourly\"|\"daily\"|\"weekly\", time?: \"HH:MM\", above?: number, below?: number, rain?: bool}  a recurring automated check/alert\nIf the request is just chat or a question about you, return {\"steps\":[],\"say\":\"...\"}.";
function plan_(q, lang) {
  if (!q) return { error: 'empty' };
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) return { error: 'ask-not-configured' };
  var now = Utilities.formatDate(new Date(), 'Asia/Jerusalem', "yyyy-MM-dd'T'HH:mm EEEE");
  var week = [];
  for (var d = 1; d <= 7; d++) week.push(Utilities.formatDate(new Date(Date.now() + d * 86400000), 'Asia/Jerusalem', 'EEEE yyyy-MM-dd'));
  var sys = PLAN_SYSTEM + '\nNOW (Israel): ' + now + '. Next days: ' + week.join('; ') + '. User language: ' + (lang === 'en' ? 'English' : 'Hebrew') + '.';
  var lastErr = '';
  for (var i = 0; i < ASK_MODELS.length; i++) {
    var r = gemini_(ASK_MODELS[i], { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: q }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 700, responseMimeType: 'application/json' } }, key);
    if (r.code === 200) {
      var c = (r.json.candidates || [])[0];
      var text = c && c.content && c.content.parts ? c.content.parts.map(function (x) { return x.text || ''; }).join('').trim() : '';
      if (text) return { plan: text, model: ASK_MODELS[i] };
    } else lastErr = r.code + ' ' + r.text;
  }
  return { error: /^429/.test(lastErr) ? 'ask-quota' : 'ask-failed' };
}

function models_() {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) return { error: 'ask-not-configured' };
  var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { muteHttpExceptions: true, headers: { 'x-goog-api-key': key } });
  var j = JSON.parse(r.getContentText());
  return { models: (j.models || []).filter(function (x) { return (x.supportedGenerationMethods || []).indexOf('generateContent') >= 0; }).map(function (x) { return x.name.replace('models/', ''); }) };
}


/* ---------- AI agent team: coordinator ("crew") and decision maker ("decide") ---------- */
var CREW_SYSTEM = "You are the coordinator of AI LIFE, a personal assistant app in Israel. A team of specialist agents researches with real data; you split the user's request between them.\nReply with JSON only: {\"goal\":\"<the user's goal in one short line, in the user's language>\",\"agents\":[{\"agent\":\"<name>\",\"task\":\"<what this agent checks, short, user's language>\",\"steps\":[{\"tool\":\"<tool>\",\"args\":{...}}]}],\"say\":\"<only if no research is needed: a short direct reply>\"}\nAgents and the ONLY research tools each may use:\n- shopping: product {query (in English when possible), maxPrice?}\n- realestate: realestate {city, mode: \"rent\"|\"sale\", minRooms?, maxRooms?, maxPrice?}\n- money: currency {code, amount?, to?}; markets {kind: \"stock\"|\"crypto\", query}\n- weather: weather {place?, day?: 0 today..6}\n- travel: travel {destination, kind?: \"flights\"|\"hotels\"}; weather {place, day?}\n- knowledge: info {query}; news {}\n- insurance: insurance {kind: \"car\"|\"home\"|\"health\"}\n- schedule: calendar {days?}; mail {query?}\n- home: listshow {}; shabbat {}; alerts {}\nRules: 1 to 4 agents, at most 2 steps each, only the agents the goal really needs. Use the user's saved preferences (below) to fill missing details, e.g. their city or budget. Never plan actions here (reminders, messages, lists) — the decision step does that after the research. Dates are relative to NOW below.";
var DECIDE_SYSTEM = "You are the decision maker of AI LIFE, a personal assistant app in Israel. You get the user's request, their saved preferences and decisions, and what specialist agents found with real data (each finding names its source).\nChoose the best course of action for the user and reply with JSON only:\n{\"summary\":\"<2-4 sentences answering the user directly in their language, using the real numbers from the findings>\",\"recommendation\":\"<one line: what to do>\",\"reasons\":[\"<short reason>\", \"...\"],\"actions\":[{\"tool\":\"<tool>\",\"args\":{...}}],\"remember\":[\"<a preference or decision the user stated in THIS request, worth remembering>\"]}\nAllowed action tools (at most 3, only when they clearly serve the goal): reminder {text, at?: ISO}; event {title, start: ISO, allDay?}; listadd {items:[..]}; note {text}; whatsapp {to?, text}; navigate {query}; watch {step: {tool, args}, frequency: \"hourly\"|\"daily\"|\"weekly\", time?: \"HH:MM\", above?, below?, rain?} (watch steps may use product, realestate, currency, markets, weather, insurance).\nRules: if a famous brand (JBL, Apple, Sony, Samsung, Bose…) is offered on AliExpress far below its usual price, warn that it may be an imitation and prefer an honest alternative or an official seller (Zap compares Israeli stores). Write prices exactly as in the findings, rounded to whole shekels. Never invent prices, facts, products or sources that are not in the findings. If a finding failed or is missing, say so plainly. Respect the user's saved preferences. \"remember\" holds only things the user said now (budget, city, brand, a decision), written short from the user's side like a note, e.g. \"תקציב לאוזניות: עד 200 ₪\" (not \"the user is looking for…\"), never your own guesses; [] if none. Dates/times: ISO \"YYYY-MM-DDTHH:MM\" Israel time, relative to NOW below.";

/** Long requests (the decision step sends the agents' findings) come as POST {role, q, lang}. */
function doPost(e) {
  var out;
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = (b.role === 'crew' || b.role === 'decide') ? agent_(b.role, String(b.q || '').slice(0, 9000), String(b.lang || 'he')) : { error: 'unknown' };
  } catch (err) { out = { error: String(err).slice(0, 200) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function agent_(role, q, lang) {
  if (!q) return { error: 'empty' };
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) return { error: 'ask-not-configured' };
  var now = Utilities.formatDate(new Date(), 'Asia/Jerusalem', "yyyy-MM-dd'T'HH:mm EEEE");
  var week = [];
  for (var d = 1; d <= 7; d++) week.push(Utilities.formatDate(new Date(Date.now() + d * 86400000), 'Asia/Jerusalem', 'EEEE yyyy-MM-dd'));
  var sys = (role === 'crew' ? CREW_SYSTEM : DECIDE_SYSTEM) + '\nNOW (Israel): ' + now + '. Next days: ' + week.join('; ') + '. User language: ' + (lang === 'en' ? 'English' : 'Hebrew') + '.';
  var lastErr = '';
  for (var i = 0; i < ASK_MODELS.length; i++) {
    var r = gemini_(ASK_MODELS[i], { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: q }] }],
      generationConfig: { temperature: role === 'crew' ? 0.1 : 0.3, maxOutputTokens: 1200, responseMimeType: 'application/json' } }, key);
    if (r.code === 200) {
      var c = (r.json.candidates || [])[0];
      var text = c && c.content && c.content.parts ? c.content.parts.map(function (x) { return x.text || ''; }).join('').trim() : '';
      if (text) return { plan: text, model: ASK_MODELS[i] };
    } else lastErr = r.code + ' ' + r.text;
  }
  return { error: /^429/.test(lastErr) ? 'ask-quota' : 'ask-failed' };
}
