package app.circling;

import android.content.Context;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * "Saved map": keeps map files (vector tiles, style, fonts, icons, or raster tiles) the user has already looked at, so the map still shows
 * offline. Only tiles the WebView asks for are stored (no bulk prefetching, per the OSM tile
 * policy). Up to 200 MB, oldest first out, refreshed after 7 days when online.
 */
final class TileCache {
    static final long MAX_BYTES = 200L * 1024 * 1024;
    static final long FRESH_MS = 7L * 24 * 3600 * 1000;
    /** Style and tile-index files point at the current tile build, so they are checked daily. */
    static final long FRESH_INDEX_MS = 24L * 3600 * 1000;
    private static final String VECTOR_HOST = "https://tiles.openfreemap.org/";
    private static final Pattern TILE = Pattern.compile(
            "^https://[^?#]+/\\d+/\\d+/\\d+(@2x)?\\.(png|jpg|jpeg|webp)(\\?[^#]*)?$");
    private static final String UA = "Circling/1.0 (Android; private family location app)";

    private final File dir;
    private int writes = 0;
    volatile int servedOffline = 0;

    TileCache(Context ctx) {
        dir = new File(ctx.getCacheDir(), "tiles");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
    }

    static boolean isTile(String url) {
        // MapTiler (satellite) tiles are not stored: its terms limit offline copies, so the WebView loads them itself
        if (url == null || url.contains(".daumcdn.net/") || url.contains(".kakao.com/") || url.contains(".kakaocdn.net/")) return false;   // Kakao: their terms forbid storing map images
        return !url.startsWith("https://api.maptiler.com/") &&
                (url.startsWith(VECTOR_HOST) || TILE.matcher(url).matches());
    }

    WebResourceResponse get(String url, boolean online) {
        File f = new File(dir, key(url));
        boolean have = f.isFile() && f.length() > 0;
        String mime = mime(url);
        long fresh = mime.equals("application/json") ? FRESH_INDEX_MS : FRESH_MS;
        if (have && (!online || System.currentTimeMillis() - f.lastModified() < fresh)) {
            if (!online) servedOffline++;
            return file(f, mime);
        }
        if (online) {
            try {
                byte[] data = fetch(url);
                if (data != null) {
                    File tmp = new File(dir, f.getName() + "." + Thread.currentThread().getId() + ".tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) {
                        out.write(data);
                    }
                    if (!tmp.renameTo(f)) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    if (++writes % 40 == 0) trim();
                    return bytes(data, mime);
                }
            } catch (Exception ignored) {
                // fall through to the stored copy
            }
        }
        if (have) return file(f, mime);
        return notFound();
    }

    long size() {
        long s = 0;
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) s += f.length();
        return s;
    }

    void clear() {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
    }

    private synchronized void trim() {
        File[] files = dir.listFiles();
        if (files == null) return;
        long total = 0;
        for (File f : files) total += f.length();
        if (total <= MAX_BYTES) return;
        Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : files) {
            if (total <= MAX_BYTES * 9 / 10) break;
            total -= f.length();
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static byte[] fetch(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent", UA);
        try {
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toByteArray();
            }
        } finally {
            c.disconnect();
        }
    }

    private static Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Cache-Control", "no-store");
        return h;
    }

    private static WebResourceResponse file(File f, String mime) {
        try {
            return new WebResourceResponse(mime, null, 200, "OK", headers(), new FileInputStream(f));
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse bytes(byte[] data, String mime) {
        return new WebResourceResponse(mime, null, 200, "OK", headers(), new ByteArrayInputStream(data));
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", null, 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String url) {
        String u = url.toLowerCase();
        int q = u.indexOf('?');
        if (q >= 0) u = u.substring(0, q);
        if (u.endsWith(".pbf") || u.endsWith(".mvt")) return "application/x-protobuf";
        if (u.endsWith(".json") || (u.startsWith(VECTOR_HOST) && !u.endsWith(".png"))) return "application/json";
        if (u.contains(".jpg") || u.contains(".jpeg")) return "image/jpeg";
        if (u.contains(".webp")) return "image/webp";
        return "image/png";
    }

    private static String key(String url) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(url.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(url.hashCode());
        }
    }
}
