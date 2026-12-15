package com.ailife.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** AI LIFE home-screen widget: robot, today's date, next calendar events, quick buttons. */
public class AiLifeWidget extends AppWidgetProvider {
    static final String PREFS = "ailife_widget";
    static final String ACTION_REFRESH = "com.ailife.app.WIDGET_REFRESH";
    private static final Locale HE = new Locale("he", "IL");
    private static final int[] ROWS = {R.id.ev1, R.id.ev2, R.id.ev3};

    static void refreshAll(Context ctx) {
        Intent i = new Intent(ctx, AiLifeWidget.class).setAction(ACTION_REFRESH);
        ctx.sendBroadcast(i);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (ACTION_REFRESH.equals(intent.getAction())) {
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, AiLifeWidget.class));
            if (ids.length > 0) update(ctx, m, ids, goAsync());
            return;
        }
        super.onReceive(ctx, intent);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        update(ctx, m, ids, goAsync());
    }

    private static void update(final Context ctx, final AppWidgetManager m, final int[] ids, final PendingResult pending) {
        // Draw right away (date + cached events), then fetch fresh events in the background.
        render(ctx, m, ids, cached(ctx), null);
        new Thread(() -> {
            try {
                SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String url = p.getString("url", ""), token = p.getString("token", "");
                if (url.isEmpty() || token.isEmpty()) {
                    render(ctx, m, ids, null, "חבר את Google באפליקציה כדי לראות כאן את האירועים שלך");
                    return;
                }
                String json = fetch(url + "?action=events&days=14&token=" + URLEncoder.encode(token, "UTF-8"));
                JSONObject o = new JSONObject(json);
                if (o.has("error")) { render(ctx, m, ids, cached(ctx), null); return; }
                JSONArray items = o.optJSONArray("items");
                p.edit().putString("cache", items == null ? "[]" : items.toString()).apply();
                render(ctx, m, ids, items, null);
            } catch (Exception e) {
                render(ctx, m, ids, cached(ctx), null);
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static JSONArray cached(Context ctx) {
        try { return new JSONArray(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("cache", "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }

    private static String fetch(String u) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setInstanceFollowRedirects(true);
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            return sb.toString();
        } finally {
            c.disconnect();
        }
    }

    private static PendingIntent open(Context ctx, String to, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("ailife://open?to=" + to), ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String dayLabel(Calendar ev, Calendar now) {
        Calendar t = (Calendar) now.clone();
        if (sameDay(ev, t)) return "היום";
        t.add(Calendar.DAY_OF_YEAR, 1);
        if (sameDay(ev, t)) return "מחר";
        return new SimpleDateFormat("EEE d/M", HE).format(ev.getTime());
    }

    private static boolean sameDay(Calendar a, Calendar b) {
        return a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR);
    }

    private static void render(Context ctx, AppWidgetManager m, int[] ids, JSONArray items, String message) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_ailife);
        Date now = new Date();
        v.setTextViewText(R.id.date, new SimpleDateFormat("EEEE, d בMMMM", HE).format(now));

        List<String> lines = new ArrayList<>();
        if (items != null) {
            Calendar nowC = Calendar.getInstance();
            for (int i = 0; i < items.length() && lines.size() < ROWS.length; i++) {
                JSONObject e = items.optJSONObject(i);
                if (e == null) continue;
                long start = e.optLong("start"), end = e.optLong("end", start);
                if (end < now.getTime() && !(e.optBoolean("allDay") && sameDayMs(start, now.getTime()))) continue;
                Calendar c = Calendar.getInstance();
                c.setTimeInMillis(start);
                String when = dayLabel(c, nowC) + (e.optBoolean("allDay") ? "" : " " + new SimpleDateFormat("HH:mm", HE).format(c.getTime()));
                lines.add(when + "  •  " + e.optString("title", "אירוע"));
            }
        }
        for (int i = 0; i < ROWS.length; i++) {
            if (i < lines.size()) { v.setTextViewText(ROWS[i], lines.get(i)); v.setViewVisibility(ROWS[i], View.VISIBLE); }
            else v.setViewVisibility(ROWS[i], View.GONE);
        }
        String empty = message != null ? message : (lines.isEmpty() ? "אין אירועים קרובים ביומן ✨" : null);
        v.setTextViewText(R.id.empty, empty == null ? "" : empty);
        v.setViewVisibility(R.id.empty, empty == null ? View.GONE : View.VISIBLE);

        v.setOnClickPendingIntent(R.id.header, open(ctx, "home", 1));
        Intent ask = new Intent(ctx, QuickAskActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        v.setOnClickPendingIntent(R.id.ask_bar, PendingIntent.getActivity(ctx, 8, ask, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        Intent askVoice = new Intent(ctx, QuickAskActivity.class).putExtra("voice", true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        v.setOnClickPendingIntent(R.id.ask_mic, PendingIntent.getActivity(ctx, 9, askVoice, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.events, open(ctx, "calendar", 2));
        v.setOnClickPendingIntent(R.id.btn_chat, open(ctx, "home", 3));
        v.setOnClickPendingIntent(R.id.btn_cal, open(ctx, "calendar", 4));
        v.setOnClickPendingIntent(R.id.btn_music, open(ctx, "music", 5));
        v.setOnClickPendingIntent(R.id.btn_news, open(ctx, "news", 6));
        Intent r = new Intent(ctx, AiLifeWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(ctx, 7, r, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        m.updateAppWidget(ids, v);
    }

    private static boolean sameDayMs(long a, long b) {
        Calendar x = Calendar.getInstance(), y = Calendar.getInstance();
        x.setTimeInMillis(a); y.setTimeInMillis(b);
        return sameDay(x, y);
    }
}
