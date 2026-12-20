package app.circling;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

/**
 * Short, distinct vibration patterns for the app's moments (tap, check-in, long press, place alerts, error).
 * Phones that can vary strength get the waveform; others get the closest built-in click, or a plain short buzz.
 */
final class CirclingHapticHelper {
    private CirclingHapticHelper() { }

    private static final class P {
        final long[] t; final int[] a; final int predefined;
        P(long[] t, int[] a, int predefined) { this.t = t; this.a = a; this.predefined = predefined; }
    }

    private static P pattern(String name) {
        switch (name) {
            case "tap":           return new P(new long[]{0, 12}, new int[]{0, 90}, 2 /* EFFECT_TICK */);
            case "success":       return new P(new long[]{0, 16, 48, 24}, new int[]{0, 110, 0, 185}, 0 /* EFFECT_CLICK */);
            case "longpress":     return new P(new long[]{0, 22}, new int[]{0, 170}, 5 /* EFFECT_HEAVY_CLICK */);
            case "alertOn":       return new P(new long[]{0, 12, 35, 18}, new int[]{0, 80, 0, 145}, 1 /* EFFECT_DOUBLE_CLICK */);
            case "alertOff":      return new P(new long[]{0, 14}, new int[]{0, 65}, 2);
            case "error":         return new P(new long[]{0, 25, 40, 25, 40, 35}, new int[]{0, 160, 0, 160, 0, 210}, -1);
            default:              return null;
        }
    }

    static void play(Context ctx, String name) {
        P p = pattern(name);
        if (p == null) return;
        Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        try {
            if (v.hasAmplitudeControl()) { v.vibrate(VibrationEffect.createWaveform(p.t, p.a, -1)); return; }
            if (p.predefined >= 0 && Build.VERSION.SDK_INT >= 29) { v.vibrate(VibrationEffect.createPredefined(p.predefined)); return; }
            long total = 0; for (int i = 1; i < p.t.length; i += 2) total += p.t[i];
            v.vibrate(VibrationEffect.createOneShot(Math.max(10, total), VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Exception ignored) { }
    }
}
