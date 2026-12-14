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
