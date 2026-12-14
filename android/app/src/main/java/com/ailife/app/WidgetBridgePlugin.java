package com.ailife.app;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the web app hand the home-screen widget its Google connection (relay URL + token), kept on the phone only. */
@CapacitorPlugin(name = "AilifeWidget")
public class WidgetBridgePlugin extends Plugin {
    @PluginMethod
    public void setConfig(PluginCall call) {
        Context ctx = getContext();
        String url = call.getString("url", "");
        String token = call.getString("token", "");
        ctx.getSharedPreferences(AiLifeWidget.PREFS, Context.MODE_PRIVATE).edit()
            .putString("url", url).putString("token", token).apply();
        AiLifeWidget.refreshAll(ctx);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        AiLifeWidget.refreshAll(getContext());
        call.resolve();
    }
}
