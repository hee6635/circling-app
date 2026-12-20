package app.circling;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Updates from the home server: the home server keeps the newest signed APK in Home Assistant's www folder
 * (served at /local/circling/), next to circling.json { versionCode, versionName, sha256, size }.
 * The app checks that file, downloads the APK, checks its SHA-256 and hands it to Android's installer.
 * Same signing key, so the app's data stays.
 */
class Updater {
    interface Js { void run(String code); }

    static final String ACTION_STATUS = "app.circling.INSTALL_STATUS";

    private final Activity act;
    private final Js js;
    private volatile boolean busy;

    Updater(Activity a, Js js) { this.act = a; this.js = js; }

    static int installedVersion() { return BuildConfig.VERSION_CODE; }

    /** base like http://192.168.50.243/local/circling/  -> App.onUpdateInfo({...}) or App.onUpdateInfo(null, reason) */
    void check(String base) {
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(new String(get(base + "circling.json", 64 * 1024, null), "UTF-8"));
                j.put("installed", installedVersion());
                j.put("newer", j.optInt("versionCode", 0) > installedVersion());
                js.run("App.onUpdateInfo&&App.onUpdateInfo(" + j + ")");
            } catch (Exception e) {
                js.run("App.onUpdateInfo&&App.onUpdateInfo(null," + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
            }
        }, "update-check").start();
    }

    /** Downloads and installs. Progress: App.onUpdateProgress(pct); problems: App.onUpdateFail(reason). */
    void install(String base) {
        if (busy) return;
        if (!act.getPackageManager().canRequestPackageInstalls()) {
            // Android asks once: "allow installing from this app"
            js.run("App.onUpdateFail&&App.onUpdateFail('permission')");
            try {
                act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName())));
            } catch (Exception ignored) { }
            return;
        }
        busy = true;
        new Thread(() -> {
            File apk = new File(act.getCacheDir(), "update.apk");
            try {
                JSONObject j = new JSONObject(new String(get(base + "circling.json", 64 * 1024, null), "UTF-8"));
                if (j.optInt("versionCode", 0) <= installedVersion()) { js.run("App.onUpdateFail&&App.onUpdateFail('latest')"); return; }
                download(base + "circling.apk?v=" + j.optInt("versionCode"), apk, j.optLong("size", 0));
                String want = j.optString("sha256", "");
                if (!want.isEmpty() && !want.equalsIgnoreCase(sha256(apk))) { js.run("App.onUpdateFail&&App.onUpdateFail('checksum')"); return; }
                js.run("App.onUpdateProgress&&App.onUpdateProgress(100)");
                act.runOnUiThread(() -> { try { commit(apk); } catch (Exception e) { js.run("App.onUpdateFail&&App.onUpdateFail(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); } });
            } catch (Exception e) {
                js.run("App.onUpdateFail&&App.onUpdateFail(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
            } finally { busy = false; }
        }, "update-download").start();
    }

    private void commit(File apk) throws Exception {
        PackageInstaller pi = act.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(act.getPackageName());
        p.setSize(apk.length());
        int id = pi.createSession(p);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("circling.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent back = new Intent(act, act.getClass()).setAction(ACTION_STATUS).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent sent = PendingIntent.getActivity(act, 7, back, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
            s.commit(sent.getIntentSender());
        }
    }

    /** The installer reports back to the activity: show its confirm screen, or tell the page what happened. */
    void onStatus(Intent i) {
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); act.startActivity(confirm); }
        } else if (st != PackageInstaller.STATUS_SUCCESS) {
            String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            js.run("App.onUpdateFail&&App.onUpdateFail(" + JSONObject.quote(st == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : String.valueOf(msg)) + ")");
        }
    }

    private void download(String url, File to, long expect) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(20000);
        if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
        long total = c.getContentLengthLong(); if (total <= 0) total = expect;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[64 * 1024]; long got = 0; int n, last = -1;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n); got += n;
                if (total > 0) { int pct = (int) Math.min(99, got * 100 / total); if (pct != last) { last = pct; js.run("App.onUpdateProgress&&App.onUpdateProgress(" + pct + ")"); } }
            }
        } finally { c.disconnect(); }
    }

    private static byte[] get(String url, int max, String accept) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url + (url.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis()).openConnection();
        c.setConnectTimeout(5000); c.setReadTimeout(8000); c.setUseCaches(false);
        if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) { b.write(buf, 0, n); if (b.size() > max) throw new Exception("too big"); }
            return b.toByteArray();
        } finally { c.disconnect(); }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) { byte[] buf = new byte[64 * 1024]; int n; while ((n = in.read(buf)) > 0) md.update(buf, 0, n); }
        StringBuilder sb = new StringBuilder(); for (byte x : md.digest()) sb.append(String.format("%02x", x));
        return sb.toString();
    }
}
