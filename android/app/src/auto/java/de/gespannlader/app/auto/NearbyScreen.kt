package de.gespannlader.app.auto

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.format.DateUtils
import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.constraints.ConstraintManager
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarColor
import androidx.car.app.model.CarIcon
import androidx.car.app.model.Distance
import androidx.car.app.model.DistanceSpan
import androidx.car.app.model.ItemList
import androidx.car.app.model.ListTemplate
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.location.LocationRequestCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import de.gespannlader.app.BuildConfig
import de.gespannlader.app.DriveRules
import de.gespannlader.app.R
import de.gespannlader.app.WidgetStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Liste „In der Nähe“. Sofort beim Öffnen, danach jede Minute und auf Knopfdruck neu gerechnet, ohne Internet.
 * Geortet wird nur, solange diese Ansicht im Auto offen ist. Die Positionen stehen nur im Arbeitsspeicher.
 *
 * Ohne eigene Karte: Die Karte von Android Auto (PlaceListMapTemplate) zoomt auf vielen Displays zu nah heran und bleibt nach einem
 * App-Wechsel stehen (geprüft 2026-12-31). Google Maps läuft auf breiten Displays daneben weiter.
 *
 * Achtung, Grenze von Android Auto: Ändern sich Kopfzeile, Zeilenzahl oder ein Zeilentitel, zählt das als neuer Bildschirm, und nach
 * fünf davon schließt Android Auto die App. Darum steht im Titel nur die
 * Entfernung (als DistanceSpan, das zählt nicht als Änderung); alles andere steht in den Zeilen darunter.
 */
class NearbyScreen(carContext: CarContext) : Screen(carContext), DefaultLifecycleObserver {

    /** Warum es gerade keine Liste gibt. */
    private enum class Problem(val text: Int) {
        NO_LIST(R.string.auto_no_list), NO_PERMISSION(R.string.auto_no_permission),
        GPS_OFF(R.string.auto_gps_off), NO_FIX(R.string.auto_no_fix)
    }

    private val track = Track()
    private var rows: List<AutoRow>? = null
    private var listTime = 0L
    private var problem: Problem? = null
    /** Einmal in der Gegend von Österreich, bleibt der Hinweis stehen: Jeder Wechsel der Kopfzeile zählt als neuer Bildschirm. */
    private var austria = false
    private var listening = false
    private var clock: Job? = null
    private var openedAt = 0L
    /** Hier wurde die Liste zuletzt gerechnet. */
    private var listAt: DriveRules.Fix? = null

    private val listener = LocationListenerCompat { onLocation(it) }

    init { lifecycle.addObserver(this) }

    override fun onStart(owner: LifecycleOwner) {
        openedAt = SystemClock.elapsedRealtime()
        val test = if (BuildConfig.DEBUG) AutoTest.read(carContext) else null
        if (test == null) listen()
        clock = lifecycleScope.launch {
            if (test != null) launch { while (isActive) { onFix(test.fix(SystemClock.elapsedRealtime())); delay(1000) } }
            launch { delay(FIRST_FIX_MS); if (rows == null) update() }   // nicht länger als 10 Sekunden nur „lädt“ zeigen
            while (isActive) { delay(test?.updateMs ?: UPDATE_MS); if (test == null && !listening) listen(); update() }
        }
        lifecycleScope.launch { update() }
    }

    override fun onStop(owner: LifecycleOwner) {
        clock?.cancel()
        if (listening) try { locationManager()?.let { LocationManagerCompat.removeUpdates(it, listener) } } catch (e: SecurityException) { }
        listening = false
        log("Ansicht zu")
    }

    private fun locationManager() = carContext.getSystemService(LocationManager::class.java)

    private fun hasPermission() = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { ContextCompat.checkSelfPermission(carContext, it) == PackageManager.PERMISSION_GRANTED }

    private fun provider(): String? {
        val on = locationManager()?.getProviders(true) ?: return null
        return listOf("fused", LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .firstOrNull { it in on && (it != "fused" || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) }
    }

    @SuppressLint("MissingPermission")
    private fun listen() {
        val lm = locationManager() ?: return
        if (!hasPermission() || !LocationManagerCompat.isLocationEnabled(lm)) return
        val provider = provider() ?: return
        val request = LocationRequestCompat.Builder(FIX_MS).setQuality(LocationRequestCompat.QUALITY_HIGH_ACCURACY).build()
        try {
            // Ein frischer bekannter Standort reicht für die erste Liste, dann muss niemand warten.
            lm.getProviders(true).mapNotNull { lm.getLastKnownLocation(it) }.maxByOrNull { it.elapsedRealtimeNanos }
                ?.takeIf { SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos < LAST_KNOWN_MS * 1_000_000 }?.let { onLocation(it) }
            LocationManagerCompat.requestLocationUpdates(lm, provider, request, ContextCompat.getMainExecutor(carContext), listener)
            listening = true
        } catch (e: SecurityException) { }
    }

    private fun onLocation(loc: Location) = onFix(
        DriveRules.Fix(loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy.toDouble() else 1000.0, loc.elapsedRealtimeNanos / 1_000_000),
    )

    private fun onFix(fix: DriveRules.Fix) {
        track.onFix(fix)
        log("Standort ±${fix.accuracy.toInt()} m")
        // Erste Position, oder das Auto ist plötzlich woanders (Autozug, Ansicht lange zu): nicht erst zur nächsten Minute rechnen.
        val here = track.estimate ?: return
        if (listAt?.let { DriveRules.meters(it, here) > JUMP_M } != false) { listAt = here; lifecycleScope.launch { update() } }
    }

    /** Liste neu rechnen und anzeigen. Fällt der Standort länger aus, kommt ein Hinweis statt alter Entfernungen. */
    private suspend fun update() {
        val now = SystemClock.elapsedRealtime()
        listAt = track.estimate
        val here = track.estimate
        val heading = track.heading(now)
        // Manche Autos melden im Stand sehr hohe Grenzen. Mit Hunderten Zeilen hängt sich die Ansicht auf, darum nie mehr als 6.
        val max = minOf(MAX_ROWS, carContext.getCarService(ConstraintManager::class.java).getContentLimit(ConstraintManager.CONTENT_LIMIT_TYPE_LIST))
        val labels = labels()
        val (list, found) = withContext(Dispatchers.Default) {
            val list = AutoList.parse(try { WidgetStore.autoFile(carContext).readText() } catch (e: Exception) { null }, System.currentTimeMillis())
            list to here?.let { h -> list?.let { AutoRows.build(AutoSort.nearest(it.stations, h.lat, h.lon, heading, max), labels) } }
        }
        val off = locationManager()?.let { LocationManagerCompat.isLocationEnabled(it) } != true
        val age = if (here == null) Long.MAX_VALUE else now - here.time
        problem = when {
            list == null -> Problem.NO_LIST
            !hasPermission() && age > OFF_MS -> Problem.NO_PERMISSION
            off && age > OFF_MS -> Problem.GPS_OFF
            found == null && now - openedAt < FIRST_FIX_MS - 500 -> null   // noch kurz warten
            age > LOST_MS -> Problem.NO_FIX
            else -> null
        }
        if (list == null) rows = null else if (found != null) { rows = found; listTime = list.time }
        if (here != null) austria = austria || (here.lat in 46.37..49.03 && here.lon in 9.53..17.17)   // AT_BOX aus app.js
        log("Liste neu: ${rows?.size ?: "-"} Zeilen, Richtung ${if (heading == null) "unbekannt" else "bekannt"}, ${problem ?: "ok"}")
        invalidate()
    }

    override fun onGetTemplate(): Template {
        val text = WidgetStore.localized(carContext)   // Sprache wie in der App und im Widget
        return problem?.let { message(text, it) } ?: list(text)
    }

    private fun refresh() { lifecycleScope.launch { if (!listening) listen(); update() } }

    // setTitle/setHeaderAction gelten als veraltet, der Nachfolger setHeader braucht aber Car API 7. Diese hier gehen überall.
    @Suppress("DEPRECATION")
    private fun message(text: Context, problem: Problem) = MessageTemplate.Builder(text.getString(problem.text))
        .setTitle(text.getString(R.string.auto_title))
        .setHeaderAction(Action.APP_ICON)
        .addAction(Action.Builder().setTitle(text.getString(R.string.auto_refresh)).setOnClickListener { refresh() }.build())
        .build()

    @Suppress("DEPRECATION")
    private fun list(text: Context): Template {
        val rows = rows ?: return ListTemplate.Builder().setTitle(text.getString(R.string.auto_title)).setHeaderAction(Action.APP_ICON).setLoading(true).build()
        val day = DateUtils.formatDateTime(text, listTime, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_NUMERIC_DATE or DateUtils.FORMAT_NO_YEAR)
        val items = ItemList.Builder()
        rows.forEach { items.addItem(row(it)) }
        val refresh = Action.Builder().setIcon(icon(R.drawable.auto_refresh, CarColor.DEFAULT)).setOnClickListener { refresh() }.build()
        return ListTemplate.Builder()
            .setTitle(text.getString(if (austria) R.string.auto_near_austria else R.string.auto_near, day))
            .setHeaderAction(Action.APP_ICON)
            .setActionStrip(ActionStrip.Builder().addAction(refresh).build())
            .setSingleList(items.build())
            .build()
    }

    private fun row(r: AutoRow): Row {
        // Das Leerzeichen ersetzt Android Auto durch die Entfernung (km oder Meilen kommen von dort). Der Titeltext selbst bleibt so immer gleich.
        val title = SpannableString(" ")
        val distance = if (r.km < 9.95) Distance.create(r.km, Distance.UNIT_KILOMETERS_P1) else Distance.create(Math.round(r.km).toDouble(), Distance.UNIT_KILOMETERS)
        title.setSpan(DistanceSpan.create(distance), 0, 1, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        val sign = if (r.station.rang) icon(R.drawable.auto_rangieren, TURQUOISE) else icon(R.drawable.auto_durchfahrt, GREEN)
        return Row.Builder().setTitle(title).addText(r.name).addText(r.details).setImage(sign, Row.IMAGE_TYPE_ICON).build()
    }

    private fun icon(id: Int, color: CarColor) = CarIcon.Builder(IconCompat.createWithResource(carContext, id)).setTint(color).build()

    private fun labels(): AutoRows.Labels {
        val text = WidgetStore.localized(carContext)
        return AutoRows.Labels(
            green = text.getString(R.string.auto_green), turquoise = text.getString(R.string.auto_turquoise), aside = text.getString(R.string.auto_aside),
            kw = { text.getString(R.string.widget_kw, it) }, price = { text.getString(R.string.widget_price, it) }, noPrice = text.getString(R.string.widget_price_unknown),
        )
    }

    /** Nur Debug-Version, ohne Positionen: adb logcat -s GLAuto */
    private fun log(line: String) { if (BuildConfig.DEBUG) android.util.Log.d("GLAuto", line) }

    companion object {
        const val UPDATE_MS = 60_000L
        private const val MAX_ROWS = 6
        private const val JUMP_M = 5_000.0
        private const val OFF_MS = 2 * 60_000L
        /** Lang genug für Tunnel und für „ungefährer Standort“, der nur etwa alle 10 Minuten kommt. */
        private const val LOST_MS = 15 * 60_000L
        private const val FIX_MS = 5_000L
        private const val FIRST_FIX_MS = 10_000L
        private const val LAST_KNOWN_MS = 2 * 60_000L
        // Farben wie im Widget (Tag, Nacht)
        private val GREEN = CarColor.createCustom(Color.rgb(0x1F, 0x8F, 0x4E), Color.rgb(0x3D, 0xBE, 0x73))
        private val TURQUOISE = CarColor.createCustom(Color.rgb(0x17, 0xA7, 0xB5), Color.rgb(0x3C, 0xC6, 0xD3))
    }
}
