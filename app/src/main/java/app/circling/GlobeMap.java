package app.circling;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PointF;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.util.Base64;
import android.view.View;
import android.view.animation.LinearInterpolator;

import org.json.JSONArray;
import org.json.JSONObject;
import org.maplibre.android.MapLibre;
import org.maplibre.android.camera.CameraPosition;
import org.maplibre.android.camera.CameraUpdateFactory;
import org.maplibre.android.geometry.LatLng;
import org.maplibre.android.maps.MapLibreMap;
import org.maplibre.android.maps.MapView;
import org.maplibre.android.maps.Style;
import org.maplibre.android.maps.UiSettings;
import org.maplibre.android.style.layers.FillLayer;
import org.maplibre.android.style.layers.LineLayer;
import org.maplibre.android.style.layers.Property;
import org.maplibre.android.style.layers.SymbolLayer;
import org.maplibre.android.style.sources.GeoJsonSource;
import org.maplibre.geojson.Feature;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static org.maplibre.android.style.expressions.Expression.get;
import static org.maplibre.android.style.layers.PropertyFactory.fillColor;
import static org.maplibre.android.style.layers.PropertyFactory.iconAllowOverlap;
import static org.maplibre.android.style.layers.PropertyFactory.iconIgnorePlacement;
import static org.maplibre.android.style.layers.PropertyFactory.iconImage;
import static org.maplibre.android.style.layers.PropertyFactory.iconRotate;
import static org.maplibre.android.style.layers.PropertyFactory.iconRotationAlignment;
import static org.maplibre.android.style.layers.PropertyFactory.lineCap;
import static org.maplibre.android.style.layers.PropertyFactory.lineColor;
import static org.maplibre.android.style.layers.PropertyFactory.lineJoin;
import static org.maplibre.android.style.layers.PropertyFactory.lineWidth;
import static org.maplibre.android.style.layers.PropertyFactory.symbolSortKey;

/**
 * MapLibre Native under the page, for everywhere outside Korea (OpenFreeMap vector tiles, same style as the web map).
 * Same contract as NativeMap + NativeOverlays: the page shows, moves and pads it, sends pin pictures and overlay ops
 * (see NativeOverlays for the op list), and hears back camera moves, taps and long presses (App.onNative*).
 * Overlays live in this class's own state and are rebuilt whenever a new style loads. Main thread only.
 */
class GlobeMap {
    private static final String OFM_LIBERTY = "https://tiles.openfreemap.org/styles/liberty";
    private static final String S_PEOPLE = "c_people", S_PLACES = "c_places", S_BEAMS = "c_beams", S_ACC = "c_acc",
            S_CIRC = "c_circ", S_DRAFT = "c_draft", S_TRAIL = "c_trail";

    private final Activity act;
    private final NativeMap.Js js;
    private final float density;
    final MapView view;
    private MapLibreMap ml;
    private Style style;
    private boolean started, ready, userMove;
    private double startLat = 0, startLon = 0, startZoom = 3;
    private int padTop = 0, padBottom = 0;
    private String styleJson;

    // overlay state
    private static class Pin {
        String layer = "people";
        boolean hasImg, hasPos, hd;
        double lat, lon;
        float rank = 1, accR, deg;
        ValueAnimator anim;
    }
    private final Map<String, Pin> pins = new LinkedHashMap<>();
    private final Map<String, Bitmap> imgs = new LinkedHashMap<>();
    private JSONArray circles = new JSONArray(), trailSegs = new JSONArray();
    private int trailColor = 0xD91F8A6B;
    private String tracking = "";
    private Bitmap beamBmp;

    GlobeMap(Activity a, NativeMap.Js js) {
        this.act = a; this.js = js;
        this.density = a.getResources().getDisplayMetrics().density;
        MapLibre.getInstance(a);
        view = new MapView(a);
        view.onCreate(null);
        view.setVisibility(View.GONE);
    }

    boolean ready() { return ready; }

    void show(double lat, double lon, double zoom) {
        view.setVisibility(View.VISIBLE);
        if (!started) {
            started = true; startLat = lat; startLon = lon; startZoom = zoom;
            view.onStart(); view.onResume();
            view.getMapAsync(m -> { ml = m; setup(); });
        } else move(lat, lon, zoom, 0);
    }

    void hide() { view.setVisibility(View.GONE); }

    private void setup() {
        UiSettings u = ml.getUiSettings();
        u.setCompassEnabled(false); u.setLogoEnabled(false); u.setAttributionEnabled(false);   // the page shows the credit line
        u.setRotateGesturesEnabled(false); u.setTiltGesturesEnabled(false);                   // the page's pins assume north up, flat
        ml.moveCamera(CameraUpdateFactory.newLatLngZoom(new LatLng(startLat, startLon), startZoom));
        if (padTop > 0 || padBottom > 0) ml.moveCamera(CameraUpdateFactory.paddingTo(0, padTop, 0, padBottom));
        ml.addOnCameraMoveStartedListener(reason -> {
            boolean user = reason == MapLibreMap.OnCameraMoveStartedListener.REASON_API_GESTURE;
            if (user) { userMove = true; tracking = ""; }
            js.run("App.onNativeMoveStart&&App.onNativeMoveStart(" + user + ")");
        });
        ml.addOnCameraIdleListener(() -> { report(userMove); userMove = false; });
        ml.addOnMapClickListener(ll -> {
            PointF p = ml.getProjection().toScreenLocation(ll);
            try {
                List<Feature> hit = ml.queryRenderedFeatures(p, new String[]{S_PEOPLE});
                if (!hit.isEmpty() && hit.get(0).hasProperty("id")) {
                    js.run("App.onNativePin&&App.onNativePin(" + JSONObject.quote(hit.get(0).getStringProperty("id")) + ")");
                    return true;
                }
            } catch (Exception ignored) { }
            js.run("App.onNativeTap&&App.onNativeTap(" + (p.x / density) + "," + (p.y / density) + ")");
            return true;
        });
        ml.addOnMapLongClickListener(ll -> {
            js.run("App.onNativeLongPress&&App.onNativeLongPress(" + ll.getLatitude() + "," + ll.getLongitude() + ")");
            return true;
        });
        loadStyle();
    }

    /** The page sends the same style the web map uses (colours, language of labels); until then, plain Liberty. */
    void setStyleJson(String json) {
        if (json == null || json.isEmpty() || json.equals(styleJson)) return;
        styleJson = json;
        if (ml != null) loadStyle();
    }

    private void loadStyle() {
        Style.Builder b = styleJson != null ? new Style.Builder().fromJson(styleJson) : new Style.Builder().fromUri(OFM_LIBERTY);
        style = null;
        ml.setStyle(b, s -> { style = s; addLayers(); redrawAll(); if (!ready) { ready = true; js.run("App.onNativeReady&&App.onNativeReady()"); report(false); } });
    }

    private void addLayers() {
        for (String id : new String[]{S_ACC, S_CIRC, S_DRAFT, S_TRAIL, S_PLACES, S_BEAMS, S_PEOPLE}) style.addSource(new GeoJsonSource(id));
        style.addLayer(new FillLayer("c_acc_f", S_ACC).withProperties(fillColor(0x141F8A6B)));
        style.addLayer(new LineLayer("c_acc_l", S_ACC).withProperties(lineColor(0x401F8A6B), lineWidth(1.5f)));
        style.addLayer(new FillLayer("c_circ_f", S_CIRC).withProperties(fillColor(0x1A1F8A6B)));
        style.addLayer(new LineLayer("c_circ_l", S_CIRC).withProperties(lineColor(0x801F8A6B), lineWidth(2f)));
        style.addLayer(new FillLayer("c_draft_f", S_DRAFT).withProperties(fillColor(0x261F8A6B)));
        style.addLayer(new LineLayer("c_draft_l", S_DRAFT).withProperties(lineColor(0xCC1F8A6B), lineWidth(2f)));
        style.addLayer(new LineLayer("c_trail_case", S_TRAIL).withProperties(lineColor(Color.WHITE), lineWidth(8f),
                lineJoin(Property.LINE_JOIN_ROUND), lineCap(Property.LINE_CAP_ROUND)));
        style.addLayer(new LineLayer("c_trail_l", S_TRAIL).withProperties(lineColor(trailColor), lineWidth(5f),
                lineJoin(Property.LINE_JOIN_ROUND), lineCap(Property.LINE_CAP_ROUND)));
        style.addLayer(new SymbolLayer("c_places_s", S_PLACES).withProperties(iconImage(get("img")), iconAllowOverlap(true), iconIgnorePlacement(true),
                symbolSortKey(get("rank"))));
        style.addImage("c_beam", beam());
        style.addLayer(new SymbolLayer("c_beams_s", S_BEAMS).withProperties(iconImage("c_beam"), iconAllowOverlap(true), iconIgnorePlacement(true),
                iconRotate(get("rot")), iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP)));
        style.addLayer(new SymbolLayer(S_PEOPLE, S_PEOPLE).withProperties(iconImage(get("img")), iconAllowOverlap(true), iconIgnorePlacement(true),
                symbolSortKey(get("rank"))));
    }

    private void redrawAll() {
        if (style == null) return;
        for (Map.Entry<String, Bitmap> e : imgs.entrySet()) style.addImage(e.getKey(), e.getValue());
        drawPins(); drawCircles(); drawTrail();
        try { style.getLayer("c_trail_l").setProperties(lineColor(trailColor)); } catch (Exception ignored) { }
    }

    // ------------------------------------------------------------------ camera

    private void report(boolean user) {
        if (ml == null) return;
        CameraPosition cam = ml.getCameraPosition();
        if (cam == null || cam.target == null) return;
        double lat = cam.target.getLatitude(), lon = cam.target.getLongitude(), z = cam.zoom;
        double mpp = 78271.51696 * Math.cos(Math.toRadians(lat)) / Math.pow(2, z);
        PointF c = ml.getProjection().toScreenLocation(cam.target);
        js.run(String.format(Locale.US, "App.onNativeMoveEnd&&App.onNativeMoveEnd(%.7f,%.7f,%.4f,%.6f,%.1f,%.1f,%b)",
                lat, lon, z, mpp, c.x / density, c.y / density, user));
    }

    void move(double lat, double lon, double zoom, int ms) {
        if (ml == null) { startLat = lat; startLon = lon; startZoom = zoom; return; }
        if (ms > 0) ml.easeCamera(CameraUpdateFactory.newLatLngZoom(new LatLng(lat, lon), zoom), ms);
        else ml.moveCamera(CameraUpdateFactory.newLatLngZoom(new LatLng(lat, lon), zoom));
    }

    void padding(int topPx, int bottomPx) {
        padTop = topPx; padBottom = bottomPx;
        if (ml != null) ml.moveCamera(CameraUpdateFactory.paddingTo(0, topPx, 0, bottomPx));
    }

    // ------------------------------------------------------------------ overlays

    void sync(String json) {
        try {
            JSONArray a = new JSONArray(json);
            boolean pinsDirty = false;
            for (int i = 0; i < a.length(); i++) {
                try { pinsDirty |= op(a.getJSONObject(i)); } catch (Exception ignored) { }
            }
            if (pinsDirty) drawPins();
        } catch (Exception ignored) { }
    }

    private Pin pin(String id) { Pin p = pins.get(id); if (p == null) { p = new Pin(); pins.put(id, p); } return p; }

    /** One op; returns true when the pins need redrawing. */
    private boolean op(JSONObject o) throws Exception {
        String kind = o.getString("op"), id = o.optString("id", "");
        switch (kind) {
            case "img": {
                Pin p = pin(id);
                String s = o.getString("png");
                byte[] raw = Base64.decode(s.substring(s.indexOf(',') + 1), Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (bmp == null) return false;
                Bitmap c = centered(bmp, (float) o.getDouble("ax"), (float) o.getDouble("ay"));
                imgs.put("i_" + id, c);
                if (style != null) style.addImage("i_" + id, c);
                p.hasImg = true;
                p.rank = (float) o.optDouble("rank", 1);
                p.layer = "places".equals(o.optString("layer")) ? "places" : "people";
                if (!p.hasPos) { p.lat = o.getDouble("lat"); p.lon = o.getDouble("lon"); p.hasPos = true; }
                return true;
            }
            case "pos": {
                Pin p = pin(id);
                glide(id, p, o.getDouble("lat"), o.getDouble("lon"), o.optInt("ms", 0));
                return true;
            }
            case "acc": { Pin p = pin(id); p.accR = (float) o.optDouble("r", 0); return true; }
            case "hd": {
                Pin p = pin(id);
                p.hd = o.optBoolean("show", false);
                if (p.hd) p.deg = (float) o.optDouble("deg", 0);
                return true;
            }
            case "del": {
                Pin p = pins.remove(id);
                if (p != null && p.anim != null) p.anim.cancel();
                imgs.remove("i_" + id);
                if (style != null) try { style.removeImage("i_" + id); } catch (Exception ignored) { }
                if (tracking.equals(id)) tracking = "";
                return true;
            }
            case "circles": { circles = o.getJSONArray("list"); drawCircles(); return false; }
            case "trail": {
                trailSegs = o.optJSONArray("segs") == null ? new JSONArray() : o.getJSONArray("segs");
                int color = 0xFF1F8A6B;
                try { color = Color.parseColor(o.optString("color", "#1F8A6B")); } catch (Exception ignored) { }
                trailColor = (color & 0x00FFFFFF) | 0xD9000000;
                if (style != null) try { style.getLayer("c_trail_l").setProperties(lineColor(trailColor)); } catch (Exception ignored) { }
                drawTrail();
                return false;
            }
            case "track": {
                Pin p = id.isEmpty() ? null : pins.get(id);
                tracking = p == null ? "" : id;
                if (p != null && ml != null) ml.easeCamera(CameraUpdateFactory.newLatLng(new LatLng(p.lat, p.lon)), 400);
                return false;
            }
        }
        return false;
    }

    /** Glides a pin (with its beam and accuracy circle) to a new fix; the camera follows when it rides along. */
    private void glide(String id, Pin p, double tLat, double tLon, int ms) {
        if (p.anim != null) p.anim.cancel();
        if (ms <= 0 || !p.hasPos) { p.lat = tLat; p.lon = tLon; p.hasPos = true; follow(id, p); return; }
        double fLat = p.lat, fLon = p.lon;
        ValueAnimator va = ValueAnimator.ofFloat(0f, 1f).setDuration(ms);
        va.setInterpolator(new LinearInterpolator());
        va.addUpdateListener(a -> {
            float k = (float) a.getAnimatedValue();
            p.lat = fLat + (tLat - fLat) * k; p.lon = fLon + (tLon - fLon) * k;
            drawPins(); follow(id, p);
        });
        p.anim = va;
        va.start();
    }

    private void follow(String id, Pin p) {
        if (ml != null && tracking.equals(id)) ml.moveCamera(CameraUpdateFactory.newLatLng(new LatLng(p.lat, p.lon)));
    }

    private void drawPins() {
        if (style == null) return;
        StringBuilder people = fc(), places = fc(), beams = fc(), acc = fc();
        for (Map.Entry<String, Pin> e : pins.entrySet()) {
            Pin p = e.getValue();
            if (!p.hasPos) continue;
            String pt = point(p.lat, p.lon);
            if (p.hasImg) {
                StringBuilder sb = "places".equals(p.layer) ? places : people;
                add(sb, "{\"type\":\"Feature\",\"geometry\":" + pt + ",\"properties\":{\"id\":" + JSONObject.quote(e.getKey())
                        + ",\"img\":" + JSONObject.quote("i_" + e.getKey()) + ",\"rank\":" + p.rank + "}}");
            }
            if (p.hd) add(beams, "{\"type\":\"Feature\",\"geometry\":" + pt + ",\"properties\":{\"rot\":" + p.deg + "}}");
            if (p.accR > 0) add(acc, "{\"type\":\"Feature\",\"geometry\":" + circle(p.lat, p.lon, p.accR) + ",\"properties\":{}}");
        }
        set(S_PEOPLE, people); set(S_PLACES, places); set(S_BEAMS, beams); set(S_ACC, acc);
    }

    private void drawCircles() {
        if (style == null) return;
        StringBuilder norm = fc(), draft = fc();
        for (int i = 0; i < circles.length(); i++) {
            JSONObject c = circles.optJSONObject(i);
            if (c == null) continue;
            add(c.optBoolean("draft") ? draft : norm, "{\"type\":\"Feature\",\"geometry\":"
                    + circle(c.optDouble("lat"), c.optDouble("lon"), (float) c.optDouble("r")) + ",\"properties\":{}}");
        }
        set(S_CIRC, norm); set(S_DRAFT, draft);
    }

    private void drawTrail() {
        if (style == null) return;
        StringBuilder sb = fc();
        for (int s = 0; s < trailSegs.length(); s++) {
            JSONArray pts = trailSegs.optJSONArray(s);
            if (pts == null || pts.length() < 2) continue;
            StringBuilder line = new StringBuilder("{\"type\":\"Feature\",\"properties\":{},\"geometry\":{\"type\":\"LineString\",\"coordinates\":[");
            for (int i = 0; i < pts.length(); i++) {
                JSONArray q = pts.optJSONArray(i);
                if (i > 0) line.append(',');
                line.append('[').append(q.optDouble(1)).append(',').append(q.optDouble(0)).append(']');
            }
            add(sb, line.append("]}}").toString());
        }
        set(S_TRAIL, sb);
    }

    private static StringBuilder fc() { return new StringBuilder("{\"type\":\"FeatureCollection\",\"features\":["); }
    private static void add(StringBuilder fc, String f) { if (fc.charAt(fc.length() - 1) != '[') fc.append(','); fc.append(f); }
    private void set(String src, StringBuilder fc) {
        try { GeoJsonSource s = (GeoJsonSource) style.getSource(src); if (s != null) s.setGeoJson(fc.append("]}").toString()); } catch (Exception ignored) { }
    }
    private static String point(double lat, double lon) { return "{\"type\":\"Point\",\"coordinates\":[" + lon + "," + lat + "]}"; }
    private static String circle(double lat, double lon, float r) {
        StringBuilder sb = new StringBuilder("{\"type\":\"Polygon\",\"coordinates\":[[");
        double k = r / 111320.0, c = Math.cos(Math.toRadians(lat));
        for (int i = 0; i <= 64; i++) {
            double a = i / 64.0 * Math.PI * 2;
            if (i > 0) sb.append(',');
            sb.append('[').append(lon + k * Math.sin(a) / c).append(',').append(lat + k * Math.cos(a)).append(']');
        }
        return sb.append("]]}").toString();
    }

    /** Pads a picture so its anchor point sits in the middle: MapLibre centres icons on their point. */
    private Bitmap centered(Bitmap b, float ax, float ay) {
        int w = b.getWidth(), h = b.getHeight();
        float px = ax * w, py = ay * h;
        int W = Math.max(1, (int) Math.ceil(2 * Math.max(px, w - px))), H = Math.max(1, (int) Math.ceil(2 * Math.max(py, h - py)));
        Bitmap o = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        new Canvas(o).drawBitmap(b, W / 2f - px, H / 2f - py, null);
        o.setDensity(act.getResources().getDisplayMetrics().densityDpi);   // drawn in screen pixels
        return o;
    }

    /** Soft sage cone pointing up (north); rotated to the direction of travel. */
    private Bitmap beam() {
        if (beamBmp != null) return beamBmp;
        int s = Math.round(190 * density / 2f) * 2;
        Bitmap b = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        Paint pt = new Paint(Paint.ANTI_ALIAS_FLAG);
        float cx = s / 2f;
        pt.setShader(new RadialGradient(cx, cx, cx, new int[]{0x731F8A6B, 0x401F8A6B, 0x001F8A6B}, new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
        c.drawArc(new RectF(0, 0, s, s), -90 - 24, 48, true, pt);
        b.setDensity(act.getResources().getDisplayMetrics().densityDpi);
        return beamBmp = b;
    }

    void resume() { if (started) try { view.onResume(); } catch (Exception ignored) { } }
    void pause() { if (started) try { view.onPause(); } catch (Exception ignored) { } }
    void finish() { try { if (started) { view.onPause(); view.onStop(); } view.onDestroy(); } catch (Exception ignored) { } }
}
