package de.gespannlader.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.location.LocationRequestCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.util.Date

/**
 * Fahrt-Modus: Unterwegs bekommt das Widget nach 5 Minuten oder 3 km die nächsten Lader zum aktuellen Standort.
 * Wann aktualisiert und wann beendet wird, steht in [DriveRules].
 *
 * Startet nur durch einen Tipp auf „Fahrt starten“ im Widget (App dabei sichtbar), nie von selbst. Solange er läuft, steht eine
 * Benachrichtigung mit „Beenden“ da. Der Standort bleibt auf dem Gerät: Die Liste wird hier aus den gespeicherten
 * Ladern berechnet, ohne Internet. Akku: etwa eine Abfrage pro Minute mit ausgewogener Genauigkeit, GPS nur kurz,
 * wenn sonst kein brauchbarer Standort kommt.
 */
class DriveService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val handler = Handler(Looper.getMainLooper())
    private var rules = DriveRules(SystemClock.elapsedRealtime())
    private var listening = false
    /** Nur Debug-Version: Positionen kommen vom PC, die echten werden dann nicht abgefragt. */
    private var simulated = false
    private var lastFix: Location? = null
    /** Neuester brauchbarer Standort, für „Aktualisieren“ im Widget. */
    private var latest: Pair<Location, DriveRules.Fix>? = null
    private var lastGps = 0L
    private val gpsCancel = CancellationSignal()

    // Compat: Bis Android 10 stürzt eine App sonst ab, wenn GPS während der Fahrt ausgeschaltet wird.
    private val listener = LocationListenerCompat { onFix(it) }

    private val tick = object : Runnable {
        override fun run() {
            if (check()) handler.postDelayed(this, rules.timing.fixMs)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { log("Beenden"); stopSelf(); return START_NOT_STICKY }
            ACTION_CHECK -> { if (!listening) stopSelf() else if (check()) setAlarm(); return START_NOT_STICKY }
            ACTION_NOW -> { if (!listening) stopSelf() else updateNow(); return START_NOT_STICKY }
            ACTION_READY -> { if (!listening) stopSelf() else { log("Lader geladen"); showNotification(); lastFix?.let { update(it) } }; return START_NOT_STICKY }
        }
        try {
            val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type)
        } catch (e: Exception) { stopSelf(); return START_NOT_STICKY }   // Android erlaubt den Start gerade nicht
        if (intent?.action == ACTION_TEST) {
            if (BuildConfig.DEBUG && listening) test(intent) else stopSelf()   // nur bei laufender Fahrt
            return START_NOT_STICKY
        }

        rules = DriveRules(SystemClock.elapsedRealtime())
        if (!listening && !listen()) { stopSelf(); return START_NOT_STICKY }
        running = true
        log("Fahrt gestartet")
        restartTimers()
        redraw()
        return START_NOT_STICKY   // nach einem Abbruch durch Android nicht von selbst neu starten
    }

    @SuppressLint("MissingPermission")
    private fun listen(): Boolean {
        val lm = getSystemService(LocationManager::class.java) ?: return false
        val provider = provider(this) ?: return false
        val request = LocationRequestCompat.Builder(rules.timing.fixMs)
            .setMinUpdateIntervalMillis(rules.timing.fixMs / 2)   // misst z. B. das Navi ohnehin, darf es öfter sein
            .setQuality(LocationRequestCompat.QUALITY_BALANCED_POWER_ACCURACY)
            .build()
        return try {
            LocationManagerCompat.requestLocationUpdates(lm, provider, request, ContextCompat.getMainExecutor(this), listener)
            listening = true
            true
        } catch (e: SecurityException) { false }
    }

    private fun stopListening() {
        try { getSystemService(LocationManager::class.java)?.let { LocationManagerCompat.removeUpdates(it, listener) } } catch (e: SecurityException) { }
    }

    private fun onFix(loc: Location) {
        val fix = DriveRules.Fix(
            lat = loc.latitude, lon = loc.longitude,
            accuracy = if (loc.hasAccuracy()) loc.accuracy.toDouble() else 100.0,
            time = loc.elapsedRealtimeNanos / 1_000_000,
            kmh = if (loc.hasSpeed()) loc.speed * 3.6 else null,
        )
        val due = rules.onFix(fix)
        if (fix.accuracy <= 1000.0) latest = loc to fix
        log("Standort ±${fix.accuracy.toInt()} m, ${fix.kmh?.toInt() ?: "?"} km/h" + if (due) " → Widget" else "")
        if (due) { lastFix = loc; update(loc) }
        check()
    }

    /** Muss die Fahrt enden oder fehlt schon lange ein Standort? Gibt false zurück, wenn sie beendet wurde. */
    private fun check(): Boolean {
        val now = SystemClock.elapsedRealtime()
        if (rules.isOver(now)) { log("Automatisches Ende"); stopSelf(); return false }
        if (!simulated && rules.needsGps(now) && now - lastGps >= rules.timing.updateMs) { lastGps = now; askGpsOnce() }
        return true
    }

    /** Einmal GPS, höchstens etwa 30 Sekunden (begrenzt Android). */
    @SuppressLint("MissingPermission")
    private fun askGpsOnce() {
        val lm = getSystemService(LocationManager::class.java) ?: return
        if (LocationManager.GPS_PROVIDER !in lm.getProviders(true)) return
        log("Kein brauchbarer Standort, einmal GPS")
        try {
            LocationManagerCompat.getCurrentLocation(lm, LocationManager.GPS_PROVIDER, gpsCancel, ContextCompat.getMainExecutor(this)) { loc ->
                if (loc != null && listening) onFix(loc)
            }
        } catch (e: SecurityException) { }
    }

    private fun restartTimers() {
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, rules.timing.fixMs)
        setAlarm()
    }

    /** Der Handler steht still, solange das Handy schläft (z. B. geparkt, kein Empfang). Der Wecker beendet auch dann. */
    private fun setAlarm() {
        getSystemService(AlarmManager::class.java)
            ?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + rules.timing.updateMs, checkIntent())
    }

    private fun checkIntent() =
        PendingIntent.getService(this, 2, Intent(this, DriveService::class.java).setAction(ACTION_CHECK), PendingIntent.FLAG_IMMUTABLE)

    /** „Aktualisieren“ im Widget während der Fahrt: sofort mit dem neuesten Standort rechnen, ohne die App zu öffnen. */
    private fun updateNow() {
        val (loc, fix) = latest ?: run { log("Aktualisieren, noch kein Standort"); redraw(); return }
        log("Aktualisieren → Widget")
        rules.updatedAt(fix)
        lastFix = loc
        update(loc)
    }

    private fun update(loc: Location) {
        scope.launch(Dispatchers.Default) {
            if (WidgetStore.saveNearest(applicationContext, loc.latitude, loc.longitude)) redrawNow(applicationContext)
        }
    }

    private fun redraw() {
        // Nicht in „scope“: Das Widget soll auch beim Beenden noch neu gezeichnet werden.
        val app = applicationContext
        CoroutineScope(Dispatchers.Default).launch { redrawNow(app) }
    }

    private suspend fun redrawNow(app: Context) {
        try { NearbyWidget.refreshAll(app) } catch (e: Exception) { /* Widget zeichnet sich beim nächsten Mal */ }
    }

    /** Text wechseln, sobald die Lader da sind. Der Nutzer hat Benachrichtigungen erlaubt (siehe canNotify). */
    @SuppressLint("MissingPermission")
    private fun showNotification() {
        try { NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification()) } catch (e: SecurityException) { }
    }

    private fun notification() = WidgetStore.localized(this).let { text ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, text.getString(R.string.drive_channel), NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, DriveService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        val info = text.getString(if (WidgetStore.hasStations(this)) R.string.drive_text else R.string.drive_loading)
        NotificationCompat.Builder(this, CHANNEL)
            .setOnlyAlertOnce(true)
            .setSmallIcon(R.drawable.ic_shortcut_near)
            .setContentTitle(text.getString(R.string.drive_title))
            .setContentText(info)
            .setStyle(NotificationCompat.BigTextStyle().bigText(info))
            .setContentIntent(open)
            .addAction(0, text.getString(R.string.drive_stop), stop)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        getSystemService(AlarmManager::class.java)?.cancel(checkIntent())
        stopListening()
        listening = false
        gpsCancel.cancel()
        scope.cancel()
        lastFix = null
        latest = null
        running = false
        WidgetStore.clearStations(this)   // die große Liste wird nur während der Fahrt gebraucht
        log("Fahrt beendet")
        redraw()
        super.onDestroy()
    }

    // ---------- Nur Debug-Version: Testhilfen ----------

    /**
     * Bei laufender Fahrt vom PC aus (src/debug/AndroidManifest.xml erlaubt das nur adb):
     * adb shell am start-foreground-service -a de.gespannlader.app.DRIVE_TEST
     *   -n de.gespannlader.app.debug/de.gespannlader.app.DriveService --ez schnell true
     * „schnell“ = kurze Zeiten; --ef lat 48.1 --ef lon 11.6 --ef kmh 30 = Position vom PC.
     */
    private fun test(intent: Intent) {
        if (intent.hasExtra("schnell")) {
            val fast = intent.getBooleanExtra("schnell", true)
            rules = DriveRules(SystemClock.elapsedRealtime(), if (fast) DriveRules.Timing.FAST else DriveRules.Timing.NORMAL)
            lastGps = 0
            log(if (fast) "Schnellmodus" else "Normale Zeiten")
            if (!simulated) { stopListening(); listen() }
            restartTimers()
        }
        if (!intent.hasExtra("lat") || !intent.hasExtra("lon")) return
        if (!simulated) { simulated = true; stopListening() }
        onFix(Location("test").apply {
            latitude = intent.getFloatExtra("lat", 0f).toDouble()
            longitude = intent.getFloatExtra("lon", 0f).toDouble()
            accuracy = 10f
            if (intent.hasExtra("kmh")) speed = intent.getFloatExtra("kmh", 0f) / 3.6f
            elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos()
        })
    }

    /** Nur Debug-Version: Ablauf der Fahrt ohne Positionen, zum Auslesen nach einer Testfahrt (no_backup/fahrt-log.txt). */
    private fun log(line: String) {
        if (!BuildConfig.DEBUG) return
        android.util.Log.d("GLFahrt", line)
        try {
            val f = File(noBackupFilesDir, "fahrt-log.txt")
            if (f.length() > 200_000) f.delete()
            f.appendText(android.text.format.DateFormat.format("dd.MM. HH:mm:ss", Date()).toString() + "  " + line + "\n")
        } catch (e: Exception) { /* nur ein Extra */ }
    }

    companion object {
        private const val ACTION_STOP = "de.gespannlader.app.DRIVE_STOP"
        private const val ACTION_CHECK = "de.gespannlader.app.DRIVE_CHECK"
        private const val ACTION_READY = "de.gespannlader.app.DRIVE_READY"
        private const val ACTION_NOW = "de.gespannlader.app.DRIVE_NOW"
        private const val ACTION_TEST = "de.gespannlader.app.DRIVE_TEST"
        private const val CHANNEL = "fahrt"
        private const val NOTIFICATION_ID = 1

        /** Läuft der Fahrt-Modus gerade? Nur im Speicher: Beendet Android die App, ist auch der Fahrt-Modus aus. */
        @Volatile var running = false
            private set

        /** Nur aufrufen, solange die App sichtbar ist (sonst erlaubt Android den Standort im Dienst nicht). */
        fun start(context: Context): Boolean = try {
            ContextCompat.startForegroundService(context, Intent(context, DriveService::class.java))
            running = true
            true
        } catch (e: Exception) { false }

        /** Die Lader sind gespeichert: gleich mit dem inzwischen bekannten Standort rechnen. */
        fun stationsReady(context: Context) {
            try { context.startService(Intent(context, DriveService::class.java).setAction(ACTION_READY)) } catch (e: Exception) { /* nächster Standort */ }
        }

        /** „Aktualisieren“ im Widget während der Fahrt. Gibt false zurück, wenn der Dienst nicht erreichbar war. */
        fun updateNow(context: Context): Boolean = try {
            running && context.startService(Intent(context, DriveService::class.java).setAction(ACTION_NOW)) != null
        } catch (e: Exception) { false }

        /** Als Auftrag an den Dienst: stopService direkt nach dem Start würde die App abstürzen lassen. */
        fun stop(context: Context) {
            val i = Intent(context, DriveService::class.java)
            try { if (running) { context.startService(i.setAction(ACTION_STOP)); return } } catch (e: Exception) { /* dann direkt */ }
            context.stopService(i)
        }

        /** 3 Kilometer lassen sich nur mit dem genauen Standort messen; „Ungefähr“ reicht hier nicht. */
        fun hasPreciseLocation(context: Context) =
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

        /** Ohne sichtbare Benachrichtigung keine Fahrt. */
        fun canNotify(context: Context): Boolean {
            val nm = NotificationManagerCompat.from(context)
            return nm.areNotificationsEnabled() && nm.getNotificationChannelCompat(CHANNEL)?.importance != NotificationManagerCompat.IMPORTANCE_NONE
        }

        fun provider(context: Context): String? {
            val lm = context.getSystemService(LocationManager::class.java) ?: return null
            if (!LocationManagerCompat.isLocationEnabled(lm)) return null
            val on = lm.getProviders(true)
            return when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER in on -> LocationManager.FUSED_PROVIDER
                LocationManager.NETWORK_PROVIDER in on -> LocationManager.NETWORK_PROVIDER
                LocationManager.GPS_PROVIDER in on -> LocationManager.GPS_PROVIDER
                else -> null
            }
        }
    }
}
