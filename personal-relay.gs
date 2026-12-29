/**
 * AI LIFE — personal relay (Google Apps Script, runs in the owner's own Google account, free).
 * Gives the AI LIFE app access to the owner's Gmail (read), Calendar (read + create events),
 * Google Drive (search) and a Telegram bot. Every request must carry the private token that
 * setup() creates; without it nothing is returned. The token lives only in this script's
 * properties and in the owner's app settings.
 *
 * Setup: run setup() once from the editor (Google asks for permission), copy the token from
 * the log into AI LIFE → Settings → Connections.
 */

var PROPS = PropertiesService.getScriptProperties();
// The "Anyone" web-app address of this script (what the app calls) and the AI LIFE app itself.
var API_URL = 'https://script.google.com/macros/s/AKfycbzeTqNPmqxdSYNIq-GScYKt8SMhSQmlsIMPJ0TD8N5_O4H9jv7cKaU7ZcyLnnL5RW6-/exec';
var APP_URL = 'https://ai-life-5a32b.web.app/';
var MARKET_RELAY = 'https://script.google.com/macros/s/AKfycbzAh_kCXJm4pqx5-cHghWFS3CriJkIBj__42nnqBWChsI66BjcNfeIMB5cQpg8gssMX/exec';

function setup() {
  var token = PROPS.getProperty('APP_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    PROPS.setProperty('APP_TOKEN', token);
  }
  PROPS.setProperty('OWNER', Session.getEffectiveUser().getEmail());
  // touch each service once so Google asks for all permissions now
  GmailApp.getInboxUnreadCount();
  CalendarApp.getDefaultCalendar().getName();
  DriveApp.getRootFolder().getName();
  Logger.log('AI LIFE token (copy into the app): ' + token);
  return token;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function authed_(p) {
  var t = PROPS.getProperty('APP_TOKEN');
  return !!t && p.token === t;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'pair') return pair_();
  if (!authed_(p)) return json_({ error: 'unauthorized' });
  try {
    var out;
    switch (p.action) {
      case 'ping': out = { ok: true, email: Session.getEffectiveUser().getEmail(), telegram: !!PROPS.getProperty('TG_CHAT_ID'), telegramBot: !!PROPS.getProperty('TG_BOT_TOKEN') }; break;
      case 'mail': out = mail_(String(p.q || 'in:inbox'), Number(p.n) || 20); break;
      case 'thread': out = thread_(String(p.id || '')); break;
      case 'events': out = events_(Number(p.days) || 7, Number(p.from) || 0); break;
      case 'addevent': out = addEvent_(p); break;
      case 'drive': out = drive_(String(p.q || ''), Number(p.n) || 25); break;
      case 'tglink': out = tgLink_(); break;
      case 'tgsend': out = tgSend_(String(p.text || '').slice(0, 3500)); break;
      case 'bgstate': out = bgStateOut_(); break;
      case 'bgrun': bgTick(); out = bgStateOut_(); break;
      default: out = { error: 'unknown-action' };
    }
    return json_(out);
  } catch (err) {
    return json_({ error: 'failed', detail: String(err).slice(0, 300) });
  }
}

/* ---------- Gmail (read only) ---------- */

function mail_(q, n) {
  var threads = GmailApp.search(q, 0, Math.min(n, 40));
  return {
    unread: GmailApp.getInboxUnreadCount(),
    items: threads.map(function (t) {
      var m = t.getMessages();
      var last = m[m.length - 1];
      return {
        id: t.getId(),
        subject: t.getFirstMessageSubject() || '(ללא נושא)',
        from: last.getFrom(),
        date: last.getDate().getTime(),
        snippet: String(last.getPlainBody() || '').replace(/\s+/g, ' ').slice(0, 220),
        unread: t.isUnread(),
        count: m.length,
        link: 'https://mail.google.com/mail/u/0/#all/' + t.getId(),
      };
    }),
  };
}

/** One conversation in full: every message with its body (HTML and plain text) and attachment names. Read-only. */
function thread_(id) {
  if (!id) throw new Error('missing id');
  var t = GmailApp.getThreadById(id);
  if (!t) throw new Error('not found');
  var msgs = t.getMessages().slice(-20);
  return {
    id: id,
    subject: t.getFirstMessageSubject() || '(ללא נושא)',
    link: 'https://mail.google.com/mail/u/0/#all/' + id,
    messages: msgs.map(function (m) {
      var html = String(m.getBody() || '');
      return {
        from: m.getFrom(), to: m.getTo(), cc: m.getCc(),
        date: m.getDate().getTime(),
        html: html.length > 300000 ? '' : html,
        text: String(m.getPlainBody() || '').slice(0, 60000),
        attachments: m.getAttachments({ includeInlineImages: false }).map(function (a) { return { name: a.getName(), size: a.getSize() }; }),
      };
    }),
  };
}

/* ---------- Calendar ---------- */

function events_(days, from) {
  var now = new Date();
  var start = from ? new Date(from) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var end = new Date(start.getTime() + Math.min(days, 62) * 86400000);
  var list = [];
  CalendarApp.getAllCalendars().forEach(function (cal) {
    if (cal.isHidden()) return;
    cal.getEvents(start, end).forEach(function (ev) {
      list.push({
        id: ev.getId(), title: ev.getTitle() || '(ללא כותרת)', start: ev.getStartTime().getTime(), end: ev.getEndTime().getTime(),
        allDay: ev.isAllDayEvent(), location: ev.getLocation() || '', calendar: cal.getName(), color: cal.getColor(),
      });
    });
  });
  list.sort(function (a, b) { return a.start - b.start; });
  return { items: list.slice(0, 400) };
}

function addEvent_(p) {
  var title = String(p.title || '').slice(0, 200);
  var start = new Date(Number(p.start));
  var end = new Date(Number(p.end) || Number(p.start) + 3600000);
  if (!title || isNaN(start.getTime())) return { error: 'bad-event' };
  var cal = CalendarApp.getDefaultCalendar();
  var ev = p.allDay === '1' ? cal.createAllDayEvent(title, start) : cal.createEvent(title, start, end, { location: String(p.location || ''), description: 'נוצר ע״י AI LIFE' });
  return { ok: true, id: ev.getId(), title: title, start: start.getTime() };
}

/* ---------- Drive (search) ---------- */

function drive_(q, n) {
  var safe = q.replace(/['\\]/g, ' ').trim();
  var it = safe ? DriveApp.searchFiles("trashed = false and (title contains '" + safe + "' or fullText contains '" + safe + "')")
                : DriveApp.searchFiles('trashed = false');
  var out = [];
  while (it.hasNext() && out.length < Math.min(n, 50)) {
    var f = it.next();
    out.push({ id: f.getId(), name: f.getName(), url: f.getUrl(), type: f.getMimeType(), updated: f.getLastUpdated().getTime(), size: f.getSize() });
  }
  out.sort(function (a, b) { return b.updated - a.updated; });
  return { items: out };
}

/* ---------- Telegram ---------- */
// Script properties: TG_BOT_TOKEN (from @BotFather, entered by the owner). TG_CHAT_ID is found by tgLink_().

function tg_(method, payload) {
  var bot = PROPS.getProperty('TG_BOT_TOKEN');
  if (!bot) return { ok: false, error: 'telegram-not-configured' };
  var r = UrlFetchApp.fetch('https://api.telegram.org/bot' + bot + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload || {}), muteHttpExceptions: true });
  return JSON.parse(r.getContentText());
}

/** After the owner sends any message to the bot, remember that chat and point the bot's webhook here. */
function tgLink_() {
  if (!PROPS.getProperty('TG_BOT_TOKEN')) return { error: 'telegram-not-configured' };
  tg_('deleteWebhook', {});
  var u = tg_('getUpdates', { limit: 20 });
  var msgs = (u.result || []).map(function (x) { return x.message; }).filter(function (m) { return m && m.chat && m.chat.type === 'private'; });
  if (!msgs.length) return { error: 'no-message-yet' };
  var chat = msgs[msgs.length - 1].chat;
  PROPS.setProperty('TG_CHAT_ID', String(chat.id));
  var url = ScriptApp.getService().getUrl();
  if (url) tg_('setWebhook', { url: url + '?tg=' + PROPS.getProperty('APP_TOKEN') });
  tg_('sendMessage', { chat_id: chat.id, text: '✅ AI LIFE מחובר! מעכשיו תקבל כאן התראות, ואפשר לשאול אותי שאלות.' });
  return { ok: true, name: chat.first_name || '' };
}

function tgSend_(text) {
  var chat = PROPS.getProperty('TG_CHAT_ID');
  if (!chat) return { error: 'telegram-not-linked' };
  var r = tg_('sendMessage', { chat_id: chat, text: text });
  return r.ok ? { ok: true } : { error: 'telegram-failed', detail: r.description };
}

/** Messages the owner writes to the bot: answer with AI LIFE's AI (through the public market relay). */
function doPost(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'bgjobs') {
    if (!authed_(p)) return json_({ error: 'unauthorized' });
    try { return json_(bgSetJobs_(JSON.parse((e.postData && e.postData.contents) || '{}'))); }
    catch (err) { return json_({ error: 'failed', detail: String(err).slice(0, 300) }); }
  }
  if (p.tg !== PROPS.getProperty('APP_TOKEN')) return json_({ ok: false });
  var upd = JSON.parse((e.postData && e.postData.contents) || '{}');
  var m = upd.message;
  if (!m || !m.text || String(m.chat.id) !== PROPS.getProperty('TG_CHAT_ID')) return json_({ ok: true });
  // Telegram may deliver the same update again (Apps Script answers with a redirect): handle each once
  var cache = CacheService.getScriptCache(), seenKey = 'tg:' + upd.update_id;
  if (cache.get(seenKey)) return json_({ ok: true });
  cache.put(seenKey, '1', 21600);
  var text = String(m.text).trim();
  var reply;
  if (text === '/start') reply = 'שלום! אני AI LIFE. שאל אותי כל שאלה, או כתוב "יומן" לאירועים של היום והמחר, או "מיילים" למיילים שלא נקראו.';
  else if (/^\/?(יומן|calendar)$/i.test(text)) {
    var ev = events_(2).items;
    reply = ev.length ? ev.map(function (x) { return '• ' + Utilities.formatDate(new Date(x.start), 'Asia/Jerusalem', 'dd/MM HH:mm') + ' ' + x.title; }).join('\n') : 'אין אירועים ביומן היום ומחר.';
  } else if (/^\/?(מיילים|מייל|mail)$/i.test(text)) {
    var ml = mail_('is:unread in:inbox', 8);
    reply = ml.items.length ? 'מיילים שלא נקראו (' + ml.unread + '):\n' + ml.items.map(function (x) { return '• ' + x.from.replace(/<.*>/, '').trim() + ': ' + x.subject; }).join('\n') : 'אין מיילים חדשים 🎉';
  } else {
    var relay = MARKET_RELAY;
    try {
      var a = JSON.parse(UrlFetchApp.fetch(relay + '?action=ask&lang=he&q=' + encodeURIComponent(text.slice(0, 1500)), { muteHttpExceptions: true }).getContentText());
      reply = a.answer || 'לא הצלחתי לענות כרגע, נסה שוב מאוחר יותר.';
    } catch (err) { reply = 'לא הצלחתי לענות כרגע.'; }
  }
  tg_('sendMessage', { chat_id: m.chat.id, text: reply.slice(0, 4000) });
  return json_({ ok: true });
}

/**
 * One-click connect. Served by a second deployment that runs as the visitor ("user accessing",
 * only the owner): Google itself confirms who is signed in, and only the owner gets the link that
 * hands the app its address and token (in the #fragment, so it never reaches any server).
 */
function pair_() {
  var who = '';
  try { who = Session.getActiveUser().getEmail(); } catch (err) { /* not signed in */ }
  var owner = PROPS.getProperty('OWNER');
  var page;
  if (!owner || !PROPS.getProperty('APP_TOKEN')) {
    page = '<p>הסקריפט עוד לא הופעל. פתח אותו בעורך ולחץ ▷ הפעלה על setup.</p>';
  } else if (!who || who.toLowerCase() !== owner.toLowerCase()) {
    page = '<p>רק בעל החשבון (' + owner.replace(/(.).*(@.*)/, '$1***$2') + ') יכול לחבר את AI LIFE.</p>';
  } else {
    var data = Utilities.base64EncodeWebSafe(JSON.stringify({ u: API_URL, t: PROPS.getProperty('APP_TOKEN') }));
    var web = APP_URL + '#pair=' + encodeURIComponent(data);
    var app = 'ailife://pair?d=' + encodeURIComponent(data);
    page = '<h2>AI LIFE ✓</h2><p>החשבון ' + owner + ' מוכן לחיבור.</p>' +
      '<a class="b" href="' + web + '" target="_top">המשך להשלמת החיבור ←</a>';
  }
  return HtmlService.createHtmlOutput(
    '<meta name="viewport" content="width=device-width,initial-scale=1"><div dir="rtl" style="font-family:system-ui,Arial;max-width:420px;margin:12vh auto;text-align:center;color:#e8eefc;background:#0b1230;padding:28px;border-radius:20px">' +
    '<style>.b{display:inline-block;margin-top:14px;padding:12px 20px;border-radius:12px;background:linear-gradient(90deg,#22d3ee,#2f6bff,#8b5cf6);color:#fff;text-decoration:none;font-weight:700}</style>' + page + '</div>')
    .setTitle('AI LIFE – חיבור Google').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ======================================================================================
 * Background automations (24/7): the app sends its automation tasks here ("bgjobs"); a free
 * time trigger (every 15 minutes) runs the due checks with real data and sends alerts to the
 * owner's Telegram. The app reads the results back ("bgstate") so every device shows them.
 * Data: Open-Meteo (weather), Frankfurter/ECB (rates), CoinGecko + Yahoo (crypto/stocks),
 * the government real-estate registry, AliExpress (through the public market relay).
 * ====================================================================================== */

var TZ = 'Asia/Jerusalem';
var BG_MAX_PER_TICK = 12;

function bgSetup() {
  // Run once from the editor: Google asks for the "triggers" permission, then the trigger is created.
  bgEnsureTrigger_(true);
  Logger.log('Background runner is ' + (bgHasTrigger_() ? 'ON' : 'OFF') + ' · jobs: ' + bgJobs_().length);
}

function bgHasTrigger_() {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'bgTick'; });
}

function bgEnsureTrigger_(on) {
  var ts = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'bgTick'; });
  if (on && !ts.length) ScriptApp.newTrigger('bgTick').timeBased().everyMinutes(15).create();
  if (!on) ts.forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function bgJobs_() { try { return JSON.parse(PROPS.getProperty('BG_JOBS') || '[]'); } catch (e) { return []; } }
function bgState_() { try { return JSON.parse(PROPS.getProperty('BG_STATE') || '{}'); } catch (e) { return {}; } }
function bgNotes_() { try { return JSON.parse(PROPS.getProperty('BG_NOTES') || '[]'); } catch (e) { return []; } }

/** The app's current list of jobs (replaces the previous list; keeps what each job learned). */
function bgSetJobs_(body) {
  var jobs = (body.jobs || []).slice(0, 40);
  var state = bgState_(), next = {};
  jobs.forEach(function (j) {
    var s = state[j.id];
    if (!s || s.sig !== j.sig) {
      // new job or its settings changed: start from what the app knows
      s = { sig: j.sig, memory: j.memory || (s && s.memory) || {}, nextRun: Math.max(Number(j.nextRun) || 0, Date.now() - 60000), lastRun: s ? s.lastRun : 0, runs: s ? s.runs : 0, matches: s ? s.matches : 0, log: s ? s.log : [] };
    }
    next[j.id] = s;
  });
  PROPS.setProperty('BG_JOBS', JSON.stringify(jobs));
  PROPS.setProperty('BG_STATE', JSON.stringify(next));
  PROPS.setProperty('BG_LANG', body.lang === 'en' ? 'en' : 'he');
  var triggerOk = true;
  try { bgEnsureTrigger_(jobs.length > 0); } catch (e) { triggerOk = false; }
  return { ok: true, jobs: jobs.length, on: triggerOk ? bgHasTrigger_() : false, needsSetup: !triggerOk };
}

function bgStateOut_() {
  var on = false, needsSetup = false;
  try { on = bgHasTrigger_(); } catch (e) { needsSetup = true; }
  return { ok: true, on: on, needsSetup: needsSetup, jobs: bgJobs_().length, state: bgState_(), notes: bgNotes_(), lastTick: Number(PROPS.getProperty('BG_TICK') || 0), telegram: !!PROPS.getProperty('TG_CHAT_ID') };
}

/** Runs every 15 minutes (time trigger). */
function bgTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var jobs = bgJobs_(), state = bgState_(), notes = bgNotes_(), lang = PROPS.getProperty('BG_LANG') || 'he';
    var now = Date.now(), done = 0;
    jobs.forEach(function (j) {
      var s = state[j.id];
      if (!s || done >= BG_MAX_PER_TICK || s.nextRun > now) return;
      done++;
      var r;
      try { r = bgCheck_(j, s.memory || {}, lang); }
      catch (err) { r = { ok: false, matched: false, summary: (lang === 'he' ? 'הבדיקה נכשלה: ' : 'Check failed: ') + String(err).slice(0, 120) }; }
      var t = Date.now();
      if (r.memory) s.memory = Object.assign({}, s.memory, r.memory);
      s.lastRun = t; s.runs = (s.runs || 0) + 1;
      s.log = [{ time: t, ok: r.ok !== false, matched: !!r.notif, summary: r.summary, source: r.source || 'live' }].concat(s.log || []).slice(0, 10);
      s.nextRun = bgNext_(j, t);
      if (r.notif) {
        s.matches = (s.matches || 0) + 1;
        var note = { id: 'bg_' + j.id + '_' + t, taskId: j.id, time: t, title: r.notif.title, body: r.notif.body, href: r.notif.href || '', module: j.module, source: r.source || 'live' };
        notes.unshift(note);
        if (j.notify !== false) bgTelegram_(note);
      }
    });
    PROPS.setProperty('BG_STATE', JSON.stringify(state));
    PROPS.setProperty('BG_NOTES', JSON.stringify(notes.slice(0, 30)));
    PROPS.setProperty('BG_TICK', String(Date.now()));
  } finally { lock.releaseLock(); }
}

function bgTelegram_(note) {
  if (!PROPS.getProperty('TG_CHAT_ID')) return;
  var link = !note.href ? APP_URL + '#automations' : /^https?:/.test(note.href) ? note.href : APP_URL + '#' + note.href.replace(/^\//, '');
  try { tgSend_('🔔 ' + note.title + '\n' + note.body + '\n' + link); } catch (e) { /* ignore */ }
}

/* ---------- schedule (same rules as the app) ---------- */
function bgLocal_(ms) { // local (Israel) date parts
  var s = Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd-HH-mm-u').split('-').map(Number);
  return { y: s[0], mo: s[1], d: s[2], h: s[3], mi: s[4], dow: s[5] % 7 };
}
function bgAt_(y, mo, d, h, mi) { // a local (Israel) time → ms
  var guess = Date.UTC(y, mo - 1, d, h, mi);
  for (var k = 0; k < 2; k++) {
    var p = bgLocal_(guess);
    guess += (Date.UTC(y, mo - 1, d, h, mi) - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi));
  }
  return guess;
}
function bgNext_(j, from) {
  if (j.frequency === 'interval') return from + Math.max(15, j.intervalMin || 30) * 60000;
  if (j.frequency === 'hourly') return from + 3600000;
  var hm = String(j.time || '09:00').split(':').map(Number), p = bgLocal_(from);
  var t = bgAt_(p.y, p.mo, p.d, hm[0], hm[1] || 0);
  var days = j.days && j.days.length && j.days.length < 7 ? j.days : null;
  var want = j.frequency === 'weekly' ? [days ? days[0] : bgLocal_(t).dow] : days;
  for (var k = 0; k < 9; k++) {
    if (t > from && (!want || want.indexOf(bgLocal_(t).dow) >= 0)) return t;
    var q = bgLocal_(t + 86400000);
    t = bgAt_(q.y, q.mo, q.d, hm[0], hm[1] || 0);
  }
  return from + 86400000;
}

/* ---------- helpers ---------- */
function bgGet_(url) {
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (AI LIFE background)' } });
  if (r.getResponseCode() >= 300) throw new Error('HTTP ' + r.getResponseCode());
  return JSON.parse(r.getContentText());
}
function bgNum_(n, dec) {
  var s = Number(n).toFixed(dec || 0).split('.');
  s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return s.join('.');
}
function bgIls_(n) { return '₪' + bgNum_(n, n < 100 ? 2 : 0); }
function bgIlsCompact_(n, he) { return n >= 1e6 ? '₪' + (n / 1e6).toFixed(2) + (he ? ' מיליון' : 'M') : bgIls_(n); }

var BG_WX = { 0: ['בהיר', 'Clear'], 1: ['בהיר ברובו', 'Mostly clear'], 2: ['מעונן חלקית', 'Partly cloudy'], 3: ['מעונן', 'Cloudy'], 45: ['ערפל', 'Fog'], 48: ['ערפל', 'Fog'],
  51: ['טפטוף', 'Drizzle'], 53: ['טפטוף', 'Drizzle'], 55: ['טפטוף', 'Drizzle'], 61: ['גשם קל', 'Light rain'], 63: ['גשם', 'Rain'], 65: ['גשם חזק', 'Heavy rain'],
  80: ['ממטרים', 'Showers'], 81: ['ממטרים', 'Showers'], 82: ['ממטרים חזקים', 'Heavy showers'], 95: ['סופת רעמים', 'Thunderstorm'], 96: ['סופת רעמים', 'Thunderstorm'], 99: ['סופת רעמים', 'Thunderstorm'] };

/* ---------- one check (mirrors lib/monitor.ts in the app) ---------- */
function bgCheck_(j, mem, lang) {
  var he = lang !== 'en';
  var T = function (a, b) { return he ? a : b; };
  var NO = { ok: false, summary: T('אין חיבור לנתונים האמיתיים — לא נשלחה התראה, ננסה שוב בבדיקה הבאה', 'No connection to real data — no alert sent, will retry next check'), source: 'local' };
  var cond = j.cond || null;

  if (j.k === 'weather') {
    var w;
    try { w = bgGet_('https://api.open-meteo.com/v1/forecast?latitude=' + j.lat + '&longitude=' + j.lon + '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1'); } catch (e) { return NO; }
    var temp = Math.round(w.current.temperature_2m), sum = (BG_WX[w.current.weather_code] || ['', ''])[he ? 0 : 1];
    var hi = Math.round(w.daily.temperature_2m_max[0]), lo = Math.round(w.daily.temperature_2m_min[0]), rain = w.daily.precipitation_probability_max[0] || 0;
    if (cond && cond.kind === 'rain') {
      var rainy = rain >= (cond.min || 50);
      return { summary: T(j.name + ': סיכוי לגשם ' + rain + '%', j.name + ': ' + rain + '% chance of rain'), href: '/info',
        notif: rainy ? { title: T('☔ צפוי גשם היום ב' + j.name, '☔ Rain expected today in ' + j.name), body: T('סיכוי ' + rain + '% · ' + lo + '°–' + hi + '° — כדאי לקחת מטריה', rain + '% chance · ' + lo + '°–' + hi + '° — take an umbrella'), href: '/info' } : null };
    }
    return { summary: j.name + ': ' + temp + '°, ' + sum, notif: { title: T('🌤️ תחזית: ' + j.name, '🌤️ Forecast: ' + j.name), body: temp + '° · ' + sum + T(' · היום ', ' · today ') + lo + '°–' + hi + '°' + T(' · גשם ', ' · rain ') + rain + '%', href: '/info' } };
  }

  if (j.k === 'markets') {
    var name, price, cur, ch;
    try {
      if (j.kind === 'crypto') {
        var id = j.id;
        var cg = bgGet_('https://api.coingecko.com/api/v3/simple/price?ids=' + encodeURIComponent(id) + '&vs_currencies=usd&include_24hr_change=true');
        if (!cg[id]) {
          var sr = bgGet_('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(j.query || id));
          id = sr.coins && sr.coins[0] && sr.coins[0].id;
          if (!id) return NO;
          cg = bgGet_('https://api.coingecko.com/api/v3/simple/price?ids=' + id + '&vs_currencies=usd&include_24hr_change=true');
        }
        name = j.name || id; price = cg[id].usd; cur = '$'; ch = cg[id].usd_24h_change || 0;
      } else {
        var y = bgGet_('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(j.id) + '?range=5d&interval=1d');
        var m = y.chart.result[0].meta;
        name = j.name || m.shortName || j.id; price = m.regularMarketPrice; cur = m.currency === 'ILA' ? 'אג׳ ' : m.currency === 'USD' ? '$' : (m.currency + ' ');
        ch = m.chartPreviousClose ? (price - m.chartPreviousClose) / m.chartPreviousClose * 100 : 0;
      }
    } catch (e) { return NO; }
    var ps = cur + bgNum_(price, price < 10 ? 4 : 2), cs = (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%';
    var summary = name + ': ' + ps + ' (' + cs + ')';
    if (cond && cond.kind !== 'rain') {
      var hit = cond.kind === 'above' ? price > cond.value : price < cond.value;
      return { summary: summary, notif: hit ? { title: T('📈 ' + name + (cond.kind === 'above' ? ' עבר את ' : ' ירד מתחת ל-') + bgNum_(cond.value), '📈 ' + name + ' is ' + cond.kind + ' ' + bgNum_(cond.value)), body: T('מחיר עכשיו: ', 'Now: ') + ps + ' · ' + cs, href: '/markets' } : null };
    }
    return { summary: summary, notif: { title: '📊 ' + name, body: ps + ' · ' + cs, href: '/markets' } };
  }

  if (j.k === 'currency') {
    var code = j.code || 'USD', rate;
    try {
      var fx;
      try { fx = bgGet_('https://api.frankfurter.dev/v1/latest?from=' + code + '&to=ILS'); } catch (e) { fx = bgGet_('https://api.frankfurter.app/latest?from=' + code + '&to=ILS'); }
      rate = fx.rates.ILS;
    } catch (e) { return NO; }
    var val = rate.toFixed(3);
    if (cond && cond.kind !== 'rain') {
      var hit2 = cond.kind === 'above' ? rate > cond.value : rate < cond.value;
      return { summary: T(code + ' = ₪' + val + ' (תנאי: ' + (cond.kind === 'above' ? 'מעל ' : 'מתחת ל-') + cond.value + ')', code + ' = ₪' + val + ' (condition: ' + cond.kind + ' ' + cond.value + ')'),
        notif: hit2 ? { title: T('💱 ' + code + (cond.kind === 'above' ? ' עלה מעל ' : ' ירד מתחת ל-') + cond.value + ' ₪', '💱 ' + code + ' is ' + cond.kind + ' ₪' + cond.value), body: T('השער עכשיו: ₪', 'Current rate: ₪') + val, href: '/info' } : null };
    }
    return { summary: code + ' = ₪' + val, notif: { title: T('💱 שער ' + code, '💱 ' + code + ' rate'), body: '1 ' + code + ' = ₪' + val, href: '/info' } };
  }

  if (j.k === 'realestate') {
    var st;
    try { st = bgGet_('https://data.nadlan.gov.il/api/pages/settlement/' + j.deal + '/' + j.code + '.json'); } catch (e) { return NO; }
    var rooms = (st.trends && st.trends.rooms) || [];
    var row = rooms.filter(function (x) { return x.numRooms === j.rooms; })[0] || rooms.filter(function (x) { return x.numRooms === 'all'; })[0];
    var avg = row && row.summary && Number(row.summary.lastYearAvgPrice);
    if (!avg) return { summary: T('אין מספיק עסקאות לנתונים', 'Not enough deals for data') };
    var rent = j.deal === 'rent';
    var fmt = function (n) { return rent ? bgIls_(n) + T(' לחודש', '/mo') : bgIlsCompact_(n, he); };
    var label = j.rooms === 'all' ? T('כל הדירות', 'all apartments') : T(j.rooms + ' חדרים', j.rooms + ' rooms');
    var ver = st.version || '', city = st.settlementName || j.name;
    var memory = { median: avg, version: ver };
    var summary2 = city + ', ' + label + ': ' + fmt(avg) + T(' (נתוני ', ' (data ') + ver + ')';
    var prev = mem.median, first = prev === undefined;
    var changed = !first && (prev !== avg || mem.version !== ver);
    if (!first && !changed) return { memory: memory, summary: T('אין עדכון חדש · ', 'No new data · ') + summary2 };
    var diff = prev ? (avg - prev) / prev * 100 : 0;
    var yr = Number(row.summary.priceDifferencePercentage);
    return { memory: memory, summary: summary2, notif: {
      title: first ? T('🏠 התחלתי לעקוב: ' + city, '🏠 Now tracking: ' + city) : T('🏠 עדכון מחירים ב' + city + ': ', '🏠 Price update in ' + city + ': ') + (diff >= 0 ? '+' : '') + diff.toFixed(1) + '%',
      body: T((rent ? 'שכר דירה' : 'מחיר') + ' חציוני, ', 'Median ' + (rent ? 'rent' : 'price') + ', ') + label + ': ' + fmt(avg) + (isFinite(yr) ? ' · ' + (yr >= 0 ? '+' : '') + yr + T('% בשנה', '% a year') : ''),
      href: j.href } };
  }

  if (j.k === 'aliitem') {
    var it;
    try { it = (bgGet_(MARKET_RELAY + '?action=aliitem&ids=' + encodeURIComponent(j.pid)).products || [])[0]; } catch (e) { return NO; }
    if (!it) return { ok: false, summary: T('המוצר כבר לא זמין באליאקספרס', 'The product is no longer available on AliExpress') };
    var nm = String(j.title || it.title).slice(0, 70), pr = bgIls_(it.price), target = j.target;
    var pv = mem.price;
    var memory3 = { price: it.price, low: Math.min(it.price, mem.low !== undefined ? mem.low : it.price) };
    var hit3 = target ? it.price <= target && !(pv !== undefined && pv <= target && it.price >= pv) : pv !== undefined && it.price < pv * 0.98;
    if (pv === undefined && !hit3) return { memory: memory3, summary: nm + ': ' + pr, notif: { title: T('🛒 התחלתי לעקוב: ', '🛒 Now tracking: ') + pr, body: nm + T('. אודיע כשהמחיר יירד', ". I'll tell you when the price drops") + (target ? T(' ל-', ' to ') + bgIls_(target) : '') + '.', href: it.url } };
    if (!hit3) return { memory: memory3, summary: nm + ': ' + pr + (pv !== undefined ? T(' (קודם ', ' (was ') + bgIls_(pv) + ')' : '') };
    var pct = pv ? Math.round((pv - it.price) / pv * 100) : 0;
    return { memory: memory3, summary: nm + ': ' + pr, notif: { title: target ? T('🎯 הגיע למחיר היעד: ', '🎯 Target price reached: ') + pr : T('📉 ירידת מחיר של ' + pct + '%: ', '📉 ' + pct + '% price drop: ') + pr, body: nm + (pv !== undefined ? T(' (היה ', ' (was ') + bgIls_(pv) + ')' : ''), href: it.url } };
  }

  if (j.k === 'alisearch') {
    var prods;
    try { prods = bgGet_(MARKET_RELAY + '?action=ali&lang=' + lang + '&q=' + encodeURIComponent(j.term)).products || []; } catch (e) { return NO; }
    var popular = prods.filter(function (p) { return p.sold >= 5; });
    var base = (popular.length >= 3 ? popular : prods).filter(function (p) { return p.price > 0; });
    var sorted = base.map(function (p) { return p.price; }).sort(function (a, b) { return a - b; });
    var med = sorted[Math.floor(sorted.length / 2)] || 0;
    var pool = base.length >= 4 ? base.filter(function (p) { return p.price >= med * 0.45; }) : base;
    if (!pool.length) return { summary: T('לא נמצאו מוצרים ל״' + j.term + '״', 'No products found for “' + j.term + '”') };
    var best = pool.reduce(function (a, b) { return b.price < a.price ? b : a; });
    var tg = j.target, pl = mem.low;
    var memory4 = { low: best.price, term: j.term };
    var p4 = bgIls_(best.price), href4 = '/products?q=' + encodeURIComponent(j.term);
    var s4 = T('הכי זול ל״' + j.term + '״: ', 'Lowest for “' + j.term + '”: ') + p4;
    var body4 = String(best.title).slice(0, 90) + ' — ' + p4;
    if (tg) {
      var h4 = best.price <= tg && !(pl !== undefined && pl <= tg && best.price >= pl);
      return { memory: memory4, summary: s4 + (h4 ? '' : T(' (יעד: עד ', ' (target: ') + bgIls_(tg) + ')'), notif: h4 ? { title: T('🎯 ״' + j.term + '״ ירד ל-', '🎯 “' + j.term + '” is down to ') + p4, body: body4, href: href4 } : null };
    }
    if (pl === undefined) return { memory: memory4, summary: s4, notif: { title: T('🛒 התחלתי לעקוב אחרי ״' + j.term + '״', '🛒 Now tracking “' + j.term + '”'), body: T('המחיר הכי נמוך כרגע: ', 'Lowest right now: ') + body4, href: href4 } };
    var drop = (pl - best.price) / pl * 100;
    if (drop < 3) return { memory: memory4, summary: s4 + T(' · אין ירידה (קודם ', ' · no drop (was ') + bgIls_(pl) + ')' };
    return { memory: memory4, summary: s4, notif: { title: T('📉 ירידת מחיר של ' + drop.toFixed(0) + '%: ״' + j.term + '״', '📉 ' + drop.toFixed(0) + '% price drop: “' + j.term + '”'), body: body4 + T(' (היה ', ' (was ') + bgIls_(pl) + ')', href: href4 } };
  }

  if (j.k === 'reminder') return { summary: j.summary || j.title, source: 'local', notif: { title: j.title, body: j.body || '', href: j.href || '' } };

  return { ok: false, summary: 'unknown job', source: 'local' };
}
