package app.circling;

import android.app.Activity;
import android.graphics.Point;
import android.graphics.PointF;
import android.view.View;

import com.kakao.vectormap.GestureType;
import com.kakao.vectormap.KakaoMap;
import com.kakao.vectormap.KakaoMapReadyCallback;
import com.kakao.vectormap.KakaoMapSdk;
import com.kakao.vectormap.LatLng;
import com.kakao.vectormap.MapLifeCycleCallback;
import com.kakao.vectormap.MapOverlay;
import com.kakao.vectormap.MapType;
import com.kakao.vectormap.MapView;
import com.kakao.vectormap.camera.CameraAnimation;
import com.kakao.vectormap.camera.CameraPosition;
import com.kakao.vectormap.camera.CameraUpdateFactory;

import java.util.Locale;

/**
 * Kakao Map SDK v2 under the page (Korea, online). The page decides when it shows; this class only drives the map
 * and reports camera moves, taps and long presses back to the page (App.onNative*).
 * Every method runs on the main thread.
 */
class NativeMap {
    interface Js { void run(String code); }

    static final String PLACEHOLDER = "YOUR_NATIVE_APP_KEY";

    static boolean available() {
        String k = BuildConfig.KAKAO_NATIVE_KEY;
        return k != null && !k.isEmpty() && !PLACEHOLDER.equals(k);
    }

    private final Activity act;
    private final Js js;
    final MapView view;
    private KakaoMap km;
    private NativeOverlays ov;
    private boolean started, resumed = true;
    private double startLat = 37.5665, startLon = 126.978;
    private int startLevel = 15;
    private String type = "basic";

    NativeMap(Activity a, Js js) {
        this.act = a; this.js = js;
        KakaoMapSdk.init(a, BuildConfig.KAKAO_NATIVE_KEY);
        view = new MapView(a);
        view.setVisibility(View.GONE);
    }

    boolean visible() { return view.getVisibility() == View.VISIBLE; }

    void show(double lat, double lon, int level) {
        view.setVisibility(View.VISIBLE);
        if (!started) {
            started = true; startLat = lat; startLon = lon; startLevel = level;
            view.start(new MapLifeCycleCallback() {
                @Override public void onMapResumed() { }
                @Override public void onMapPaused() { }
                @Override public void onMapDestroy() { km = null; ov = null; }
                @Override public void onMapError(Exception e) {
                    // wrong key, key hash not registered, no network ... the page falls back to its own maps
                    js.run("App.onNativeError&&App.onNativeError(" + org.json.JSONObject.quote(String.valueOf(e.getMessage())) + ")");
                }
            }, new KakaoMapReadyCallback() {
                @Override public LatLng getPosition() { return LatLng.from(startLat, startLon); }
                @Override public int getZoomLevel() { return startLevel; }
                @Override public void onMapReady(KakaoMap m) { km = m; ready(); }
            });
        } else {
            if (km != null) km.moveCamera(CameraUpdateFactory.newCenterPosition(LatLng.from(lat, lon), level));
        }
    }

    void hide() { view.setVisibility(View.GONE); }

    boolean isReady() { return km != null && ov != null; }

    /** Pins, circles, route and camera tracking (see NativeOverlays). */
    void sync(String json) { if (ov != null) ov.apply(json); }

    private void ready() {
        setType(type);
        try { ov = new NativeOverlays(km, act.getResources().getDisplayMetrics().density, js); } catch (Exception e) { ov = null; }
        km.setOnCameraMoveStartListener((m, g) -> {
            if (g != GestureType.Unknown && ov != null) ov.userMoved();
            js.run("App.onNativeMoveStart&&App.onNativeMoveStart(" + (g != GestureType.Unknown) + ")");
        });
        km.setOnCameraMoveEndListener((m, cam, g) -> report(cam, g != GestureType.Unknown));
        km.setOnTerrainClickListener((m, ll, pt) -> tapped("App.onNativeTap", pt));
        km.setOnPoiClickListener((m, ll, id, name) -> {
            Point p = km.toScreenPoint(ll);
            if (p != null) tapped("App.onNativeTap", new PointF(p.x, p.y));
        });
        km.setOnTerrainLongClickListener((m, ll, pt) ->
                js.run("App.onNativeLongPress&&App.onNativeLongPress(" + ll.getLatitude() + "," + ll.getLongitude() + ")"));
        js.run("App.onNativeReady&&App.onNativeReady()");
        report(km.getCameraPosition(), false);
    }

    private void tapped(String fn, PointF pt) {
        if (pt == null) return;
        float d = act.getResources().getDisplayMetrics().density;
        js.run(fn + "&&" + fn + "(" + (pt.x / d) + "," + (pt.y / d) + ")");
    }

    /** Camera after a move: centre, zoom level, metres per CSS pixel and where the centre sits on screen (CSS px). */
    private void report(CameraPosition cam, boolean user) {
        if (km == null || cam == null) return;
        LatLng c = cam.getPosition();
        float d = act.getResources().getDisplayMetrics().density;
        double mpp = -1, cx = -1, cy = -1;
        try {
            Point p = km.toScreenPoint(c);
            int w = view.getWidth();
            if (p != null && w > 0) {
                cx = p.x / d; cy = p.y / d;
                LatLng a = km.fromScreenPoint(0, p.y), b = km.fromScreenPoint(w, p.y);
                if (a != null && b != null) mpp = meters(a, b) / (w / d);
            }
        } catch (Exception ignored) { }
        js.run(String.format(Locale.US, "App.onNativeMoveEnd&&App.onNativeMoveEnd(%.7f,%.7f,%d,%.6f,%.1f,%.1f,%b)",
                c.getLatitude(), c.getLongitude(), cam.getZoomLevel(), mpp, cx, cy, user));
    }

    private static double meters(LatLng a, LatLng b) {
        double r = 6371008.8, la1 = Math.toRadians(a.getLatitude()), la2 = Math.toRadians(b.getLatitude());
        double dla = la2 - la1, dlo = Math.toRadians(b.getLongitude() - a.getLongitude());
        double h = Math.sin(dla / 2) * Math.sin(dla / 2) + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) * Math.sin(dlo / 2);
        return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    void move(double lat, double lon, int level, int ms) {
        if (km == null) { startLat = lat; startLon = lon; startLevel = level; return; }
        if (ms > 0) km.moveCamera(CameraUpdateFactory.newCenterPosition(LatLng.from(lat, lon), level), CameraAnimation.from(ms, false, false));
        else km.moveCamera(CameraUpdateFactory.newCenterPosition(LatLng.from(lat, lon), level));
    }

    /** Space the page's sheet and tab bar take, so the camera centre is the middle of the part you can see. */
    void padding(int topPx, int bottomPx) { if (km != null) km.setPadding(0, topPx, 0, bottomPx); }

    void setType(String t) {
        type = t;
        if (km == null) return;
        boolean sky = "satellite".equals(t) || "hybrid".equals(t);
        km.changeMapType(sky ? MapType.SKYVIEW : MapType.NORMAL);
        if (sky) km.showOverlay(MapOverlay.SKYVIEW_HYBRID); else km.hideOverlay(MapOverlay.SKYVIEW_HYBRID);
    }

    void resume() { resumed = true; if (started) try { view.resume(); } catch (Exception ignored) { } }
    void pause() { resumed = false; if (started) try { view.pause(); } catch (Exception ignored) { } }
    void finish() { if (started) try { view.finish(); } catch (Exception ignored) { } }
}
