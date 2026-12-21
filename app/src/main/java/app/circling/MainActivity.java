package app.circling;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.RectF;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String CH_PLACES = "places";
    private static final String CH_GENERAL = "general";
    private static final int REQ_LOC = 1;
    private static final int REQ_NOTIF = 2;
    private static final int REQ_FILE = 3;
    private static final int REQ_BG = 4;
    private ValueCallback<Uri[]> fileCallback;
    /** The page is served from this https origin (mapped to the APK's assets) so the map engine's workers and fetches run in a normal secure origin. */
    static final String APP_HOST = "appassets.androidplatform.net";
    static final String APP_URL = "https://" + APP_HOST + "/assets/index.html";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<String> pending = new ArrayList<>();
    private PassThroughWebView web;
    /** Native Kakao map under the page (null when the app was built without a native key). */
    private NativeMap nmap;
    private GlobeMap globe;          // MapLibre Native, outside Korea
    private String prov = "kakao";   // which native map the page is using
    private Updater updater;
    private LocationManager lm;
    private TileCache tiles;
    private boolean pageReady = false;
    private boolean listening = false;
    private volatile boolean online = true;
    private int notifId = 100;
    private ConnectivityManager.NetworkCallback netCb;

    private final LocationListener locListener = new LocationListener() {
        @Override public void onLocationChanged(Location l) { sendLocation(l); }
        @Override public void onProviderEnabled(String p) { }
        @Override public void onProviderDisabled(String p) { js("App.onProviderOff&&App.onProviderOff()"); }
        @Override public void onStatusChanged(String p, int s, Bundle b) { }
    };

    private final BroadcastReceiver batteryRx = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            int level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            int status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
            if (level >= 0 && scale > 0) js("App.onBattery&&App.onBattery(" + Math.round(level * 100f / scale) + "," + charging + ")");
        }
    };

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        tiles = new TileCache(this);
        createChannels();

        web = new PassThroughWebView(this);
        FrameLayout root = new FrameLayout(this);
        if (NativeMap.available()) {
            try {
                nmap = new NativeMap(this, this::js);
                root.addView(nmap.view, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            } catch (Throwable t) { nmap = null; }
        }
        try {
            globe = new GlobeMap(this, this::js);
            root.addView(globe.view, 0, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        } catch (Throwable t) { globe = null; }
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setWebChromeClient(new WebChromeClient() {
            // Profile photo: the system picker (no storage permission needed)
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(pick, null), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri uri = r.getUrl();
                if (APP_HOST.equals(uri.getHost())) return asset(uri.getPath());
                String u = uri.toString();
                if ("GET".equalsIgnoreCase(r.getMethod()) && TileCache.isTile(u)) return tiles.get(u, online);
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (APP_HOST.equals(u.getHost())) return false;
                openExternal(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = true;
                for (String code : pending) web.evaluateJavascript(code, null);
                pending.clear();
                pushState();
            }
        });
        updater = new Updater(this, this::js);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.loadUrl(APP_URL);

        lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        registerReceiver(batteryRx, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        registerNetwork();
        askPermissions();
    }

    private WebResourceResponse asset(String path) {
        if (path == null || !path.startsWith("/assets/") || path.contains("..")) return null;
        String p = path.substring("/assets/".length());
        String mime = p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css"
                : p.endsWith(".woff2") ? "font/woff2" : p.endsWith(".png") ? "image/png" : p.endsWith(".svg") ? "image/svg+xml" : p.endsWith(".json") ? "application/json" : "application/octet-stream";
        try {
            return new WebResourceResponse(mime, "UTF-8", getAssets().open(p));
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", new java.util.HashMap<>(), new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (nmap != null) nmap.resume();
        if (globe != null) globe.resume();
        LocationService.appVisible = true;
        LocationService.start(this);
        startLocation();
        js("App.onResume&&App.onResume()");
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (nmap != null) nmap.pause();
        if (globe != null) globe.pause();
        LocationService.appVisible = false;
        stopLocation();
        js("App.onPause&&App.onPause()");
    }

    @Override
    protected void onDestroy() {
        try { unregisterReceiver(batteryRx); } catch (Exception ignored) { }
        if (netCb != null) {
            try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        }
        if (nmap != null) nmap.finish();
        if (globe != null) globe.finish();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && Updater.ACTION_STATUS.equals(i.getAction()) && updater != null) updater.onStatus(i);
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        pushState();
    }

    @Override
    public void onBackPressed() {
        if (!pageReady) { super.onBackPressed(); return; }
        web.evaluateJavascript("(window.App&&App.back)?App.back():false", value -> {
            if (!"true".equals(value)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != REQ_FILE || fileCallback == null) return;
        fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        fileCallback = null;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_BG) js("App.onBgState&&App.onBgState()");
        if (code == REQ_LOC) {
            js("App.onPermission&&App.onPermission(" + hasLocation() + ")");
            startLocation();
            LocationService.start(this);
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    private void js(String code) {
        main.post(() -> {
            if (web == null) return;
            if (pageReady) web.evaluateJavascript(code, null);
            else if (pending.size() < 50) pending.add(code);
        });
    }

    private void pushState() {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        js("App.onSystem&&App.onSystem(" + dark + "," + JSONObject.quote(Locale.getDefault().getCountry()) + ")");
        js("App.onNetwork&&App.onNetwork(" + online + ")");
        js("App.onPermission&&App.onPermission(" + hasLocation() + ")");
    }

    private boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void askPermissions() {
        if (!hasLocation()) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
        } else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        }
    }

    @SuppressWarnings("MissingPermission")
    private void startLocation() {
        if (listening || lm == null || !hasLocation()) return;
        try {
            Location best = null;
            for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                if (!lm.getAllProviders().contains(p)) continue;
                Location last = lm.getLastKnownLocation(p);
                if (last != null && (best == null || last.getTime() > best.getTime())) best = last;
                lm.requestLocationUpdates(p, 2000, 0, locListener, Looper.getMainLooper());
            }
            if (best != null && System.currentTimeMillis() - best.getTime() < 10 * 60 * 1000) sendLocation(best);
            listening = true;
        } catch (SecurityException ignored) {
            // permission withdrawn
        }
    }

    private void stopLocation() {
        if (!listening || lm == null) return;
        try { lm.removeUpdates(locListener); } catch (Exception ignored) { }
        listening = false;
    }

    private long lastGpsAt = 0;

    private void sendLocation(Location l) {
        // GPS and Wi-Fi/cell positions arrive in turns; indoors the network one can sit hundreds of metres off.
        // While GPS is answering, it wins.
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        long nowMs = android.os.SystemClock.elapsedRealtime();
        if (gps) lastGpsAt = nowMs;
        else if (lastGpsAt > 0 && nowMs - lastGpsAt < 20000) return;
        js("App.onGps&&App.onGps(" + l.getLatitude() + "," + l.getLongitude() + ","
                + (l.hasAccuracy() ? l.getAccuracy() : -1) + ","
                + (l.hasSpeed() ? l.getSpeed() : -1) + ","
                + (l.hasAltitude() ? l.getAltitude() : "null") + ","
                + l.getTime() + "," + JSONObject.quote(String.valueOf(l.getProvider())) + ")");
    }

    private void registerNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return;
        Network n = cm.getActiveNetwork();
        NetworkCapabilities caps = n == null ? null : cm.getNetworkCapabilities(n);
        online = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        netCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { setOnline(true); }
            @Override public void onLost(Network network) {
                Network a = cm.getActiveNetwork();
                setOnline(a != null && !a.equals(network));
            }
        };
        try { cm.registerDefaultNetworkCallback(netCb); } catch (Exception ignored) { }
    }

    private void setOnline(boolean value) {
        online = value;
        js("App.onNetwork&&App.onNetwork(" + value + ")");
    }

    private void createChannels() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CH_PLACES, getString(R.string.ch_places), NotificationManager.IMPORTANCE_HIGH));
        nm.createNotificationChannel(new NotificationChannel(CH_GENERAL, getString(R.string.ch_general), NotificationManager.IMPORTANCE_DEFAULT));
    }

    private void openExternal(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException ignored) {
            // nothing can open it
        }
    }

    private boolean tryStart(Intent i) {
        try {
            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // ------------------------------------------------------------------ bridge

    private final class Bridge {
        // ---- recording while the app is closed
        @JavascriptInterface
        public String bgDrain() { return LocationService.drain(MainActivity.this); }

        @JavascriptInterface
        public String bgState() {
            return "{\"on\":" + LocationService.enabled(MainActivity.this) + ",\"loc\":" + hasLocation() + ",\"always\":" + LocationService.hasBackground(MainActivity.this) + "}";
        }

        @JavascriptInterface
        public void bgSet(boolean on) { main.post(() -> LocationService.setEnabled(MainActivity.this, on)); }

        /** "Allow all the time": Android 11+ shows the app's location permission page for it. */
        @JavascriptInterface
        public void bgAskAlways() {
            main.post(() -> {
                if (!hasLocation()) { requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC); return; }
                if (Build.VERSION.SDK_INT >= 29) requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_BG);
            });
        }

        // ---- updates from the home server
        @JavascriptInterface
        public String appVersion() { return BuildConfig.VERSION_NAME + "|" + BuildConfig.VERSION_CODE; }

        @JavascriptInterface
        public void checkUpdate(String base) { if (updater != null && base != null && base.matches("https?://.+/")) updater.check(base); }

        @JavascriptInterface
        public void installUpdate(String base) { if (updater != null && base != null && base.matches("https?://.+/")) main.post(() -> updater.install(base)); }

        // ---- native maps under the page: Kakao in Korea, MapLibre (globe) everywhere else
        @JavascriptInterface
        public boolean nativeMapAvailable() { return nmap != null || globe != null; }

        @JavascriptInterface
        public boolean nativeKakaoAvailable() { return nmap != null; }

        @JavascriptInterface
        public boolean nativeGlobeAvailable() { return globe != null; }

        /** level: Kakao level in Korea, MapLibre zoom (fractional) abroad. p: "kakao" or "globe". */
        @JavascriptInterface
        public void nativeMapShow(double lat, double lon, double level, String p) {
            main.post(() -> {
                boolean g = "globe".equals(p);
                if (g ? globe == null : nmap == null) return;
                boolean changed = !prov.equals(g ? "globe" : "kakao");
                prov = g ? "globe" : "kakao";
                if (g) { if (nmap != null) nmap.hide(); globe.show(lat, lon, level); }
                else { if (globe != null) globe.hide(); nmap.show(lat, lon, (int) Math.round(level)); }
                web.setPassThrough(true);
                // a map that was already up keeps its old overlays: tell the page to send them again
                if (changed && (g ? globe.ready() : nmap.isReady())) js("App.onNativeReady&&App.onNativeReady()");
            });
        }

        @JavascriptInterface
        public void nativeMapHide() {
            main.post(() -> { web.setPassThrough(false); if (nmap != null) nmap.hide(); if (globe != null) globe.hide(); });
        }

        @JavascriptInterface
        public void nativeMapMove(double lat, double lon, double level, int ms) {
            main.post(() -> {
                if ("globe".equals(prov)) { if (globe != null) globe.move(lat, lon, level, ms); }
                else if (nmap != null) nmap.move(lat, lon, (int) Math.round(level), ms);
            });
        }

        @JavascriptInterface
        public void nativeMapPadding(float topCss, float bottomCss) {
            float d = getResources().getDisplayMetrics().density;
            int t = Math.round(topCss * d), b = Math.round(bottomCss * d);
            main.post(() -> { if (nmap != null) nmap.padding(t, b); if (globe != null) globe.padding(t, b); });
        }

        @JavascriptInterface
        public void nativeMapSync(String json) {
            main.post(() -> {
                if ("globe".equals(prov)) { if (globe != null) globe.sync(json); }
                else if (nmap != null) nmap.sync(json);
            });
        }

        @JavascriptInterface
        public void nativeMapType(String type) {
            main.post(() -> { if (nmap != null) nmap.setType(type); });
        }

        /** The MapLibre style (same JSON the web map uses: colours, label language). */
        @JavascriptInterface
        public void nativeGlobeStyle(String json) {
            main.post(() -> { if (globe != null) globe.setStyleJson(json); });
        }
        /** The page's UI boxes in CSS px, [[left, top, right, bottom], ...]; full = a page or pop-up covers the map. */
        @JavascriptInterface
        public void setHitAreas(String json, boolean full) {
            float d = getResources().getDisplayMetrics().density;
            List<RectF> rects = new ArrayList<>();
            try {
                JSONArray a = new JSONArray(json);
                for (int i = 0; i < a.length(); i++) {
                    JSONArray r = a.getJSONArray(i);
                    rects.add(new RectF((float) r.getDouble(0) * d, (float) r.getDouble(1) * d, (float) r.getDouble(2) * d, (float) r.getDouble(3) * d));
                }
            } catch (Exception ignored) { }
            web.setHits(rects);
            web.setFullScreen(full);
        }

        @JavascriptInterface
        public void notify(String title, String text, boolean place) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;
            Intent open = new Intent(MainActivity.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new Notification.Builder(MainActivity.this, place ? CH_PLACES : CH_GENERAL)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setColor(0xFF1F8A6B)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            try { nm.notify(notifId++, n); } catch (SecurityException ignored) { }
        }

        @JavascriptInterface
        public void haptic(String name) { CirclingHapticHelper.play(MainActivity.this, name); }

        @JavascriptInterface
        public void vibrate(int ms) {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(Math.max(10, Math.min(ms, 1000)), VibrationEffect.DEFAULT_AMPLITUDE));
        }

        @JavascriptInterface
        public void share(String text) {
            Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
            main.post(() -> tryStart(Intent.createChooser(i, getString(R.string.share_title))));
        }

        @JavascriptInterface
        public void openUrl(String url) {
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
            main.post(() -> openExternal(Uri.parse(url)));
        }

        @JavascriptInterface
        public void openMap(double lat, double lon, String label) {
            Uri geo = Uri.parse("geo:" + lat + "," + lon + "?q=" + lat + "," + lon + "(" + Uri.encode(label) + ")");
            main.post(() -> {
                if (!tryStart(new Intent(Intent.ACTION_VIEW, geo))) {
                    tryStart(new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/maps/search/?api=1&query=" + lat + "," + lon)));
                }
            });
        }

        @JavascriptInterface
        public void requestLocation() {
            main.post(() -> {
                if (!hasLocation()) {
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
                } else if (lm != null && !lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    tryStart(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
                } else {
                    stopLocation();
                    startLocation();
                }
            });
        }

        @JavascriptInterface
        public void openAppSettings() {
            main.post(() -> tryStart(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        }

        /** The phone's own emergency SOS settings; falls back to the settings app. */
        @JavascriptInterface
        public void openSafetySettings() {
            main.post(() -> {
                if (tryStart(new Intent("android.settings.SAFETY_CENTER"))) return;
                if (tryStart(new Intent("android.settings.EMERGENCY_SETTINGS"))) return;
                tryStart(new Intent(Settings.ACTION_SETTINGS));
            });
        }

        @JavascriptInterface
        public void reverseGeocode(final int id, final double lat, final double lon, final String lang) {
            new Thread(() -> {
                String text = "";
                try {
                    Locale loc = lang == null || lang.isEmpty() ? Locale.getDefault() : Locale.forLanguageTag(lang);
                    @SuppressWarnings("deprecation")
                    List<Address> list = new Geocoder(MainActivity.this, loc).getFromLocation(lat, lon, 1);
                    if (list != null && !list.isEmpty()) text = shortAddress(list.get(0));
                } catch (Exception ignored) {
                    // no geocoder or offline
                }
                js("App.onAddress&&App.onAddress(" + id + "," + JSONObject.quote(text) + ")");
            }).start();
        }

        @JavascriptInterface
        public String tileCacheInfo() {
            return "{\"bytes\":" + tiles.size() + ",\"max\":" + TileCache.MAX_BYTES + ",\"offlineHits\":" + tiles.servedOffline + "}";
        }

        @JavascriptInterface
        public void clearTileCache() {
            new Thread(tiles::clear).start();
        }

        @JavascriptInterface
        public boolean isOnline() {
            return online;
        }
    }

    private static String shortAddress(Address a) {
        StringBuilder sb = new StringBuilder();
        String[] parts = {a.getSubLocality(), a.getThoroughfare(), a.getSubThoroughfare()};
        for (String p : parts) {
            if (p == null || p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(p);
        }
        if (sb.length() == 0) {
            String line = a.getMaxAddressLineIndex() >= 0 ? a.getAddressLine(0) : null;
            if (line != null) return line;
            if (a.getLocality() != null) return a.getLocality();
        } else if (a.getLocality() != null && sb.indexOf(a.getLocality()) < 0) {
            sb.insert(0, a.getLocality() + " ");
        }
        return sb.toString();
    }
}
