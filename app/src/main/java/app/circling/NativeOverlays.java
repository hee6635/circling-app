package app.circling;

import android.animation.ValueAnimator;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.util.Base64;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;

import com.kakao.vectormap.KakaoMap;
import com.kakao.vectormap.LatLng;
import com.kakao.vectormap.label.CompetitionType;
import com.kakao.vectormap.label.Label;
import com.kakao.vectormap.label.LabelLayer;
import com.kakao.vectormap.label.LabelLayerOptions;
import com.kakao.vectormap.label.LabelOptions;
import com.kakao.vectormap.label.LabelStyle;
import com.kakao.vectormap.label.LabelStyles;
import com.kakao.vectormap.label.OrderingType;
import com.kakao.vectormap.label.TransformMethod;
import com.kakao.vectormap.shape.DotPoints;
import com.kakao.vectormap.shape.MapPoints;
import com.kakao.vectormap.shape.Polygon;
import com.kakao.vectormap.shape.PolygonOptions;
import com.kakao.vectormap.shape.PolygonStyles;
import com.kakao.vectormap.shape.Polyline;
import com.kakao.vectormap.shape.PolylineOptions;
import com.kakao.vectormap.shape.PolylineStyle;
import com.kakao.vectormap.shape.PolylineStyles;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * People, places, the GPS accuracy circle, the route and the "this spot" marker, drawn inside the native Kakao map
 * so they move with it frame by frame. The page draws each pin picture (same look as everywhere else) and sends it
 * as a PNG; this class places it, glides it to new fixes (Label.moveTo), and lets the map camera ride along.
 * Runs on the main thread.
 */
class NativeOverlays {
    private static final int SAGE = 0xFF1F8A6B;

    private final KakaoMap km;
    private final float density;
    private final NativeMap.Js js;
    private final LabelLayer people, places, beams;
    private final Map<String, Pin> pins = new HashMap<>();
    private final List<Polygon> circles = new ArrayList<>();
    private final List<Polyline> trail = new ArrayList<>();
    private String tracking = "";
    private Bitmap beamBmp;

    private static class Pin {
        Label label, beam;
        Polygon acc;
        float accR;
        double lat, lon;
        boolean hasPos;
        ValueAnimator anim;
    }

    NativeOverlays(KakaoMap km, float density, NativeMap.Js js) {
        this.km = km; this.density = density; this.js = js;
        places = km.getLabelManager().addLayer(LabelLayerOptions.from("c_places").setCompetitionType(CompetitionType.None).setZOrder(10010).setClickable(false));
        beams = km.getLabelManager().addLayer(LabelLayerOptions.from("c_beams").setCompetitionType(CompetitionType.None).setZOrder(10020).setClickable(false));
        people = km.getLabelManager().addLayer(LabelLayerOptions.from("c_people").setCompetitionType(CompetitionType.None)
                .setOrderingType(OrderingType.Rank).setZOrder(10030).setClickable(true));
        km.setOnLabelClickListener((m, layer, label) -> {
            Object t = label.getTag();
            if (!(t instanceof String) || layer != people) return false;
            js.run("App.onNativePin&&App.onNativePin(" + JSONObject.quote((String) t) + ")");
            return true;
        });
    }

    /** A gesture on the map: the camera stops riding along. */
    void userMoved() {
        if (!tracking.isEmpty()) { try { km.getTrackingManager().stopTracking(); } catch (Exception ignored) { } tracking = ""; }
    }

    void apply(String json) {
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) {
                try { op(a.getJSONObject(i)); } catch (Exception ignored) { }
            }
        } catch (Exception ignored) { }
    }

    private Pin pin(String id) { Pin p = pins.get(id); if (p == null) { p = new Pin(); pins.put(id, p); } return p; }

    private void op(JSONObject o) throws Exception {
        String kind = o.getString("op"), id = o.optString("id", "");
        switch (kind) {
            case "img": {
                Pin p = pin(id);
                String s = o.getString("png");
                byte[] raw = Base64.decode(s.substring(s.indexOf(',') + 1), Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (bmp == null) return;
                LabelStyle ls = LabelStyle.from(bmp).setAnchorPoint((float) o.getDouble("ax"), (float) o.getDouble("ay")).setApplyDpScale(false);
                LabelStyles st = km.getLabelManager().addLabelStyles(LabelStyles.from(ls));
                long rank = o.optLong("rank", 1);
                boolean isPlace = "places".equals(o.optString("layer"));
                if (!p.hasPos) { p.lat = o.getDouble("lat"); p.lon = o.getDouble("lon"); p.hasPos = true; }
                if (p.label == null) {
                    LabelLayer layer = isPlace ? places : people;
                    p.label = layer.addLabel(LabelOptions.from(id, LatLng.from(p.lat, p.lon)).setStyles(st).setRank(rank).setClickable(!isPlace));
                    if (p.label != null) p.label.setTag(id);
                } else {
                    p.label.changeStyles(st);
                    p.label.changeRank(rank);
                }
                break;
            }
            case "pos": {
                Pin p = pin(id);
                double lat = o.getDouble("lat"), lon = o.getDouble("lon");
                int ms = o.optInt("ms", 0);
                LatLng to = LatLng.from(lat, lon);
                if (p.label != null) { if (ms > 0) p.label.moveTo(to, ms); else p.label.moveTo(to); }
                if (p.beam != null) { if (ms > 0) p.beam.moveTo(to, ms); else p.beam.moveTo(to); }
                if (p.acc != null) glideCircle(p, p.lat, p.lon, lat, lon, ms);
                p.lat = lat; p.lon = lon; p.hasPos = true;
                break;
            }
            case "acc": {   // my GPS accuracy (metres); 0 hides it
                Pin p = pin(id);
                float r = (float) o.optDouble("r", 0);
                if (p.acc != null) { p.acc.remove(); p.acc = null; }
                p.accR = r;
                if (r > 0 && p.hasPos) {
                    p.acc = km.getShapeManager().getLayer().addPolygon(PolygonOptions.from(DotPoints.fromCircle(LatLng.from(p.lat, p.lon), r),
                            PolygonStyles.from(0x141F8A6B, 1.5f, 0x401F8A6B)));
                }
                break;
            }
            case "hd": {    // direction of travel (degrees from north); show=false hides it
                Pin p = pin(id);
                boolean show = o.optBoolean("show", false);
                if (!show) { if (p.beam != null) p.beam.hide(); break; }
                if (!p.hasPos) break;
                if (p.beam == null) {
                    p.beam = beams.addLabel(LabelOptions.from("b_" + id, LatLng.from(p.lat, p.lon))
                            .setStyles(LabelStyles.from(LabelStyle.from(beam()).setAnchorPoint(0.5f, 0.5f).setApplyDpScale(false)))
                            .setTransform(TransformMethod.AbsoluteRotation));
                    if (p.beam == null) break;
                    p.beam.rotateTo((float) Math.toRadians(o.optDouble("deg", 0)));
                } else {
                    p.beam.rotateTo((float) Math.toRadians(o.optDouble("deg", 0)), 400);
                }
                p.beam.show();
                break;
            }
            case "del": {
                Pin p = pins.remove(id);
                if (p == null) break;
                if (p.anim != null) p.anim.cancel();
                if (p.label != null) p.label.remove();
                if (p.beam != null) p.beam.remove();
                if (p.acc != null) p.acc.remove();
                if (tracking.equals(id)) userMoved();
                break;
            }
            case "circles": {   // place radii (and the one being edited)
                for (Polygon g : circles) g.remove();
                circles.clear();
                JSONArray list = o.getJSONArray("list");
                for (int i = 0; i < list.length(); i++) {
                    JSONObject c = list.getJSONObject(i);
                    boolean draft = c.optBoolean("draft");
                    Polygon g = km.getShapeManager().getLayer().addPolygon(PolygonOptions.from(
                            DotPoints.fromCircle(LatLng.from(c.getDouble("lat"), c.getDouble("lon")), (float) c.getDouble("r")),
                            PolygonStyles.from(draft ? 0x261F8A6B : 0x1A1F8A6B, 2f, draft ? 0xCC1F8A6B : 0x801F8A6B)));
                    if (g != null) circles.add(g);
                }
                break;
            }
            case "trail": {     // the selected person's route today, in pieces (gaps where the app was closed)
                for (Polyline l : trail) l.remove();
                trail.clear();
                JSONArray segs = o.optJSONArray("segs");
                if (segs == null) break;
                int color = SAGE;
                try { color = Color.parseColor(o.optString("color", "#1F8A6B")); } catch (Exception ignored) { }
                color = (color & 0x00FFFFFF) | 0xD9000000;
                for (int s = 0; s < segs.length(); s++) {
                    JSONArray pts = segs.getJSONArray(s);
                    if (pts.length() < 2) continue;
                    List<LatLng> ll = new ArrayList<>(pts.length());
                    for (int i = 0; i < pts.length(); i++) { JSONArray q = pts.getJSONArray(i); ll.add(LatLng.from(q.getDouble(0), q.getDouble(1))); }
                    Polyline l = km.getShapeManager().getLayer().addPolyline(PolylineOptions.from(MapPoints.fromLatLng(ll),
                            PolylineStyles.from(PolylineStyle.from(5f, color, 1.5f, Color.WHITE))));
                    if (l != null) trail.add(l);
                }
                break;
            }
            case "track": {     // camera rides along with someone ("" stops)
                Pin p = id.isEmpty() ? null : pins.get(id);
                if (p == null || p.label == null) { userMoved(); break; }
                km.getTrackingManager().startTracking(p.label);
                tracking = id;
                break;
            }
        }
    }

    /** The accuracy circle has no glide of its own: move it frame by frame alongside the pin. */
    private void glideCircle(Pin p, double fLat, double fLon, double tLat, double tLon, int ms) {
        if (p.anim != null) p.anim.cancel();
        if (ms <= 0) { p.acc.setPosition(LatLng.from(tLat, tLon)); return; }
        ValueAnimator va = ValueAnimator.ofFloat(0f, 1f).setDuration(ms);
        va.setInterpolator(new LinearInterpolator());
        va.addUpdateListener(a -> {
            float k = (float) a.getAnimatedValue();
            if (p.acc != null) p.acc.setPosition(LatLng.from(fLat + (tLat - fLat) * k, fLon + (tLon - fLon) * k));
        });
        p.anim = va;
        va.start();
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
        return beamBmp = b;
    }

    @SuppressWarnings("unused")
    private static DecelerateInterpolator ease() { return new DecelerateInterpolator(1.6f); }
}
