package app.circling;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts location recording again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i == null ? null : i.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            // a location service may start from the background only with "allow all the time"
            if (LocationService.hasBackground(c)) LocationService.start(c);
        }
    }
}
