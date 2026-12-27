package de.gespannlader.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.net.toUri

/**
 * Route Stopp für Stopp für Apps, die nur ein Ziel kennen (Waze & Co.): Die gewählte App startet zum nächsten Halt,
 * eine Benachrichtigung führt zum übernächsten. Route und Stand liegen nur auf dem Gerät, bis zum Ziel oder „Beenden“.
 */
object RouteSteps {
    private const val PREFS = "route"
    private const val CHANNEL = "route"
    private const val ID = 4201

    const val NEXT = "de.gespannlader.app.route.NEXT"
    const val AGAIN = "de.gespannlader.app.route.AGAIN"
    const val END = "de.gespannlader.app.route.END"

    /** Neue Fahrt merken. app: die gewählte App, send: Sie nimmt nur geteilten Text an statt eines geo:-Links. */
    fun prepare(context: Context, link: String, app: ComponentName, send: Boolean) {
        // Die Benachrichtigung der vorigen Fahrt würde sonst auf die neue wirken, falls die App nicht startet
        NotificationManagerCompat.from(context).cancel(ID)
        prefs(context).edit { putString("link", link).putString("app", app.flattenToString()).putBoolean("send", send).putInt("at", 1) }
    }

    /** Muss vor der ersten Benachrichtigung noch gefragt werden? */
    fun needsPermission(context: Context) = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    /** Zum gemerkten Halt losfahren; step = 1 geht vorher einen Halt weiter. */
    fun go(context: Context, step: Int = 0) {
        val p = prefs(context)
        val route = p.getString("link", null)?.let { NavLinks.parseRoute(it) }
        val app = p.getString("app", null)?.let { ComponentName.unflattenFromString(it) }
        if (route == null || app == null) { end(context); return }
        val at = (p.getInt("at", 1) + step).coerceIn(1, route.last)
        val target = route.target(at)
        val intent = if (p.getBoolean("send", false)) Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, target.search)
        else Intent(Intent.ACTION_VIEW, target.geo.toUri())
        try {
            context.startActivity(intent.setComponent(app).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {   // App inzwischen weg oder gesperrt: Stand behalten, nichts weiterzählen
            if (e !is ActivityNotFoundException && e !is SecurityException) throw e
            Toast.makeText(context, R.string.no_app_for_link, Toast.LENGTH_SHORT).show()
            return
        }
        p.edit { putInt("at", at) }
        if (at < route.last) show(context, at, route.last, app) else end(context)
    }

    fun end(context: Context) {
        NotificationManagerCompat.from(context).cancel(ID)
        prefs(context).edit { clear() }
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @SuppressLint("MissingPermission")
    private fun show(context: Context, at: Int, last: Int, app: ComponentName) {
        val text = WidgetStore.localized(context)
        val manager = NotificationManagerCompat.from(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, text.getString(R.string.route_channel), NotificationManager.IMPORTANCE_LOW))
        }
        if (!manager.areNotificationsEnabled() ||
            manager.getNotificationChannelCompat(CHANNEL)?.importance == NotificationManagerCompat.IMPORTANCE_NONE
        ) {
            Toast.makeText(context, text.getString(R.string.route_no_notify), Toast.LENGTH_LONG).show()
            return
        }
        val name = try {
            context.packageManager.getActivityInfo(app, 0).applicationInfo.loadLabel(context.packageManager).toString()
        } catch (e: PackageManager.NameNotFoundException) { app.packageName }
        val title = if (at + 1 < last) text.getString(R.string.route_next_stop, at + 1) else text.getString(R.string.route_next_end)
        val info = text.getString(R.string.route_tap, name)
        fun tap(action: String, code: Int) = PendingIntent.getActivity(
            context, code, Intent(context, RouteStepActivity::class.java).setAction(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val note = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_shortcut_near)
            .setContentTitle(title)
            .setContentText(info)
            .setStyle(NotificationCompat.BigTextStyle().bigText(info))
            .setContentIntent(tap(NEXT, 10))
            .addAction(0, text.getString(R.string.route_again, at), tap(AGAIN, 11))
            .addAction(0, text.getString(R.string.route_end), tap(END, 12))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setTimeoutAfter(24 * 60 * 60 * 1000L)
            .build()
        try { manager.notify(ID, note) } catch (e: SecurityException) { }
    }
}

/** Unsichtbar: nimmt das Antippen der Benachrichtigung an und öffnet die Navi-App (ab Android 12 nur so erlaubt). */
class RouteStepActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        when (intent?.action) {
            RouteSteps.NEXT -> RouteSteps.go(this, 1)
            RouteSteps.AGAIN -> RouteSteps.go(this)
            RouteSteps.END -> RouteSteps.end(this)
        }
        finish()
    }
}
