package app.circling;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * Keeps recording the phone's position while the app is closed (a foreground service with the
 * ongoing "sharing your location" notification). Fixes are appended to a small file; the page reads
 * and clears it when it opens and folds them into the route and trips.
 *
 * Battery: GPS every 5 s only while moving; after 3 minutes without movement it drops to Wi-Fi/cell
 * positions once a minute (plus positions other apps ask for) until the phone moves again.
 */
public class LocationService extends Service implements LocationListener {
    /** Lowest importance: no status-bar icon, no sound, folded at the bottom of the shade. (A channel's importance is fixed once made, hence the new id.) */
    private static final String CH = "tracking_quiet";
    private static final int NOTIF_ID = 7;
    private static final String PREFS = "bg";
    private static final String FILE = "bg_fixes.jsonl";
    private static final long MAX_FILE = 4L * 1024 * 1024;

    /** True while the app is on screen: the page records positions itself then. */
    static volatile boolean appVisible = false;

    private LocationManager lm;
    private boolean fast = false;
    private long lastGpsAt = 0, lastMoveAt = 0, lastLogAt = 0;
    private Location anchor, lastLog;

    // ------------------------------------------------------------------ control

    static boolean enabled(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("on", true); }

    static void setEnabled(Context c, boolean on) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("on", on).apply();
        if (on) start(c); else stop(c);
    }

    static boolean hasFine(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean hasBackground(Context c) {
        return Build.VERSION.SDK_INT < 29 || c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static void start(Context c) {
        if (!enabled(c) || !hasFine(c)) return;
        try { c.startForegroundService(new Intent(c, LocationService.class)); } catch (Exception ignored) { /* not allowed right now */ }
    }

    static void stop(Context c) {
        try { c.stopService(new Intent(c, LocationService.class)); } catch (Exception ignored) { }
    }

    /** Everything recorded while the app was closed, as a JSON array of [timeMs, lat, lon, acc, speed]; the file is cleared. */
    static synchronized String drain(Context c) {
        File f = new File(c.getFilesDir(), FILE);
        if (!f.exists()) return "[]";
        StringBuilder sb = new StringBuilder("[");
        try {
            for (String line : Files.readAllLines(f.toPath(), StandardCharsets.UTF_8)) {
                if (line.isEmpty()) continue;
                if (sb.length() > 1) sb.append(',');
                sb.append(line);
            }
        } catch (Exception ignored) { }
        f.delete();
        return sb.append(']').toString();
    }

    private static synchronized void append(Context c, Location l) {
        File f = new File(c.getFilesDir(), FILE);
        if (f.length() > MAX_FILE) return;
        String line = "[" + l.getTime() + "," + l.getLatitude() + "," + l.getLongitude() + ","
                + Math.round(l.hasAccuracy() ? l.getAccuracy() : -1) + "," + (l.hasSpeed() ? Math.round(l.getSpeed() * 10) / 10f : -1) + "]\n";
        try (FileOutputStream o = new FileOutputStream(f, true)) { o.write(line.getBytes(StandardCharsets.UTF_8)); } catch (Exception ignored) { }
    }

    // ------------------------------------------------------------------ service

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            try { nm.deleteNotificationChannel("tracking"); } catch (Exception ignored) { }
            NotificationChannel ch = new NotificationChannel(CH, getString(R.string.ch_tracking), NotificationManager.IMPORTANCE_MIN);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(0xFF1F8A6B)
                .setContentTitle(getString(R.string.tracking_title))
                .setContentText(getString(R.string.tracking_text))
                .setContentIntent(pi)
                .setOngoing(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_SERVICE)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTIF_ID, n);
        } catch (Exception e) {
            // e.g. started after a reboot without "allow all the time": wait for the app to be opened
            stopSelf();
            return;
        }
        lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        lastMoveAt = SystemClock.elapsedRealtime();
        listen(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!enabled(this) || !hasFine(this)) { stopSelf(); return START_NOT_STICKY; }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (lm != null) try { lm.removeUpdates(this); } catch (Exception ignored) { }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @SuppressWarnings("MissingPermission")
    private void listen(boolean moving) {
        if (lm == null) return;
        fast = moving;
        try {
            lm.removeUpdates(this);
            if (moving) {
                if (lm.getAllProviders().contains(LocationManager.GPS_PROVIDER)) lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5000, 5, this, Looper.getMainLooper());
                if (lm.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 15000, 10, this, Looper.getMainLooper());
            } else {
                if (lm.getAllProviders().contains(LocationManager.NETWORK_PROVIDER)) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 60000, 30, this, Looper.getMainLooper());
                if (lm.getAllProviders().contains(LocationManager.PASSIVE_PROVIDER)) lm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 10000, 20, this, Looper.getMainLooper());
            }
        } catch (SecurityException e) {
            stopSelf();
        }
    }

    @Override
    public void onLocationChanged(Location l) {
        long now = SystemClock.elapsedRealtime();
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        if (gps) lastGpsAt = now;
        else if (lastGpsAt > 0 && now - lastGpsAt < 20000) return;          // GPS is answering: it wins
        float acc = l.hasAccuracy() ? l.getAccuracy() : 100;
        if (acc > 200) return;

        // moving? measured speed, or clearly left the spot we were at
        boolean moved = (l.hasSpeed() && l.getSpeed() > 1.5f && acc < 25)
                || (anchor != null && anchor.distanceTo(l) > Math.max(100, acc * 2 + (anchor.hasAccuracy() ? anchor.getAccuracy() : 50)));
        if (anchor == null || moved) { anchor = l; if (moved) lastMoveAt = now; }
        else if (acc < (anchor.hasAccuracy() ? anchor.getAccuracy() : 100)) anchor = l;
        if (moved && !fast) listen(true);
        else if (fast && now - lastMoveAt > 180000) listen(false);

        if (appVisible) return;                                              // the page is recording itself
        if (!fast && !moved) return;                                         // resting: Wi-Fi jitter is not a route
        boolean far = lastLog == null || lastLog.distanceTo(l) > Math.max(15, acc * 0.8);
        if (far && now - lastLogAt >= 8000) {
            append(this, l);
            lastLog = l; lastLogAt = now;
        }
    }

    @Override public void onProviderEnabled(String p) { }
    @Override public void onProviderDisabled(String p) { }
    @Override public void onStatusChanged(String p, int s, Bundle b) { }
}
