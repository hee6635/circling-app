package app.circling;

import android.content.Context;
import android.graphics.Color;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.webkit.WebView;

import java.util.ArrayList;
import java.util.List;

/**
 * The app's page, drawn over the native map with a transparent background.
 * While the native map is showing, a touch that starts outside the page's UI boxes (sheet, tab bar, buttons, pins)
 * is not taken: Android then hands it to the map underneath, so dragging and pinching run natively at full frame rate.
 * Full-screen pages and pop-ups take every touch.
 */
public class PassThroughWebView extends WebView {
    private final List<RectF> hits = new ArrayList<>();
    private volatile boolean passThrough = false;   // native map visible underneath
    private volatile boolean fullScreen = true;     // a page or pop-up covers the map

    public PassThroughWebView(Context c) {
        super(c);
        setBackgroundColor(Color.TRANSPARENT);
        setOverScrollMode(OVER_SCROLL_NEVER);
    }

    public void setPassThrough(boolean on) { passThrough = on; }
    public void setFullScreen(boolean on) { fullScreen = on; }

    /** Boxes in physical pixels. */
    public synchronized void setHits(List<RectF> rects) { hits.clear(); hits.addAll(rects); }

    private synchronized boolean onUi(float x, float y) {
        for (RectF r : hits) if (r.contains(x, y)) return true;
        return false;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        // Decided once per gesture, on the first finger: the rest of the gesture follows whoever took it.
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && passThrough && !fullScreen && !onUi(e.getX(), e.getY())) return false;
        return super.dispatchTouchEvent(e);
    }
}
