package de.gespannlader.app

import android.Manifest
import android.annotation.SuppressLint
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
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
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

/**
 * Fahrmodus: Wenn das Handy schneller als 80 km/h unterwegs ist, bekommt das Widget alle 5 Minuten
 * die nächsten Lader zum aktuellen Standort.
 *
 * Startet nur, wenn man im Widget auf „Fahrt starten“ tippt (App dabei sichtbar), nie von selbst. Solange er läuft,
 * steht eine Benachrichtigung mit „Beenden“ da. Endet von selbst nach 30 Minuten ohne schnelle Fahrt.
 * Der Standort bleibt auf dem Gerät: Die Liste wird hier aus den gespeicherten Ladern berechnet, ohne Internet.
 */
class DriveService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val handler = Handler(Looper.getMainLooper())
    private val idleStop = Runnable { stopSelf() }
    private var rules = DriveRules(SystemClock.elapsedRealtime())
    private var listening = false
    private var lastFix: Location? = null

    // Compat: Bis Android 10 stürzt eine App sonst ab, wenn GPS während der Fahrt ausgeschaltet wird.
    private val listener = LocationListenerCompat { onFix(it) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stopSelf(); return START_NOT_STICKY }
        try {
            val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type)
        } catch (e: Exception) { stopSelf(); return START_NOT_STICKY }   // Android erlaubt den Start gerade nicht
        if (!listening && !listen()) { stopSelf(); return START_NOT_STICKY }
        running = true
        keepAlive()
        redraw()
        if (BuildConfig.DEBUG) testFix(intent)
        return START_NOT_STICKY   // nach einem Abbruch durch Android nicht von selbst neu starten
    }

    @SuppressLint("MissingPermission")
    private fun listen(): Boolean {
        val lm = getSystemService(LocationManager::class.java) ?: return false
        val provider = provider(this) ?: return false
        val request = LocationRequestCompat.Builder(FIX_INTERVAL_MS).setQuality(LocationRequestCompat.QUALITY_HIGH_ACCURACY).build()
        return try {
            LocationManagerCompat.requestLocationUpdates(lm, provider, request, ContextCompat.getMainExecutor(this), listener)
            listening = true
            true
        } catch (e: SecurityException) { false }
    }

    private fun onFix(loc: Location) {
        val now = SystemClock.elapsedRealtime()
        val before = lastFix
        lastFix = loc
        val kmh = if (loc.hasSpeed()) loc.speed * 3.6 else {
            // Ohne Geschwindigkeit vom GPS: aus Strecke und Zeit seit dem letzten Standort
            val s = if (before == null) 0.0 else (loc.elapsedRealtimeNanos - before.elapsedRealtimeNanos) / 1e9
            if (before == null || s < 1) 0.0 else before.distanceTo(loc) / s * 3.6
        }
        when (rules.onSpeed(kmh, now)) {
            DriveRules.Step.NOTHING -> Unit
            DriveRules.Step.FAST -> keepAlive()
            DriveRules.Step.UPDATE -> { keepAlive(); update(loc) }
            DriveRules.Step.STOP -> stopSelf()
        }
    }

    /** Auch ohne neue Standorte (GPS aus, Parkhaus) nach 30 Minuten beenden. */
    private fun keepAlive() {
        handler.removeCallbacks(idleStop)
        handler.postDelayed(idleStop, DriveRules.IDLE_MS)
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

    private fun notification() = WidgetStore.localized(this).let { text ->
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, text.getString(R.string.drive_channel), NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, DriveService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_shortcut_near)
            .setContentTitle(text.getString(R.string.drive_title))
            .setContentText(text.getString(R.string.drive_text))
            .setStyle(NotificationCompat.BigTextStyle().bigText(text.getString(R.string.drive_text)))
            .setContentIntent(open)
            .addAction(0, text.getString(R.string.drive_stop), stop)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    override fun onDestroy() {
        handler.removeCallbacks(idleStop)
        try { getSystemService(LocationManager::class.java)?.let { LocationManagerCompat.removeUpdates(it, listener) } } catch (e: SecurityException) { }
        scope.cancel()
        running = false
        WidgetStore.clearStations(this)   // die große Liste wird nur während der Fahrt gebraucht
        redraw()
        super.onDestroy()
    }

    /** Nur Debug-Version: Standort und Tempo vom PC aus vorgeben (siehe MainActivity.testDriveIfAsked). */
    private fun testFix(intent: Intent?) {
        if (intent?.hasExtra("kmh") != true) return
        onFix(Location("test").apply {
            latitude = intent.getFloatExtra("lat", 0f).toDouble()
            longitude = intent.getFloatExtra("lon", 0f).toDouble()
            speed = intent.getFloatExtra("kmh", 0f) / 3.6f
            elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos()
        })
    }

    companion object {
        private const val ACTION_STOP = "de.gespannlader.app.DRIVE_STOP"
        private const val CHANNEL = "fahrt"
        private const val NOTIFICATION_ID = 1
        private const val FIX_INTERVAL_MS = 15_000L

        /** Läuft der Fahrmodus gerade? Nur im Speicher: Beendet Android die App, ist auch der Fahrmodus aus. */
        @Volatile var running = false
            private set

        /** Nur aufrufen, solange die App sichtbar ist (sonst erlaubt Android den Standort im Dienst nicht). */
        fun start(context: Context, extras: Intent? = null): Boolean = try {
            val i = Intent(context, DriveService::class.java)
            extras?.extras?.let { i.putExtras(it) }
            ContextCompat.startForegroundService(context, i)
            true
        } catch (e: Exception) { false }

        fun stop(context: Context) { context.stopService(Intent(context, DriveService::class.java)) }

        /** Das Tempo braucht den genauen Standort; „Ungefähr“ reicht hier nicht. */
        fun hasPreciseLocation(context: Context) =
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

        fun provider(context: Context): String? {
            val on = context.getSystemService(LocationManager::class.java)?.getProviders(true) ?: return null
            return when {
                LocationManager.GPS_PROVIDER !in on -> null
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER in on -> LocationManager.FUSED_PROVIDER
                else -> LocationManager.GPS_PROVIDER
            }
        }
    }
}

/** Wenn-dann-Regel des Fahrmodus, ohne Android-Teile. Zeiten in Millisekunden. */
class DriveRules(start: Long) {
    enum class Step { NOTHING, FAST, UPDATE, STOP }

    private var lastFast = start
    private var lastUpdate: Long? = null

    fun onSpeed(kmh: Double, now: Long): Step {
        if (kmh <= MIN_KMH) return if (now - lastFast >= IDLE_MS) Step.STOP else Step.NOTHING
        lastFast = now
        val last = lastUpdate
        if (last != null && now - last < UPDATE_MS) return Step.FAST
        lastUpdate = now
        return Step.UPDATE
    }

    companion object {
        const val MIN_KMH = 80.0
        const val UPDATE_MS = 5 * 60_000L
        const val IDLE_MS = 30 * 60_000L
    }
}
