package de.gespannlader.app

import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.currentState
import androidx.glance.state.GlanceStateDefinition
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.util.Date

/**
 * Startbildschirm-Widget „Durchfahrt in der Nähe“: die 5 nächsten grünen Lader (Durchfahrt möglich), mit
 * „Ich rangiere sicher mit Anhänger“ (Einstellung der Website) gleichrangig auch türkise (ohne Abkoppeln, rangieren nötig),
 * vom letzten Standort, an dem die App benutzt wurde, im Fahrt-Modus vom aktuellen (DriveService). Sonst keine Ortung:
 * „Aktualisieren“ öffnet kurz die App, die dann den Standort holt (siehe MainActivity).
 */
class NearbyWidget : GlanceAppWidget() {

    // Exact: Das Widget kennt seine echte Größe und zeigt nur so viele Lader, wie hineinpassen.
    override val sizeMode: SizeMode = SizeMode.Exact

    // Der Zustand enthält nur einen Zeitstempel: Ändert er sich, liest das Widget die Liste neu (siehe refreshAll).
    override val stateDefinition: GlanceStateDefinition<*> = PreferencesGlanceStateDefinition

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            currentState<Preferences>()[STAMP]   // nur lesen: Ändert sich der Stempel, wird neu gezeichnet
            Content(WidgetStore.localized(context), WidgetStore.load(context))
        }
    }

    @Composable
    private fun Content(ctx: Context, snap: WidgetStore.Snapshot?) {
        val height = LocalSize.current.height.value
        // Flaches Widget (z. B. Handy quer): kein Fußbereich, „Ich bin an einem Lader“ wandert nach oben.
        val compact = height < 170f
        val hint = snap?.at == true
        val width = LocalSize.current.width.value
        val driving = DriveService.running
        val drive = ctx.getString(if (driving) R.string.drive_stop_short else R.string.drive_start)
        val driveAction = if (driving) actionRunCallback<StopDrive>() else activity(ctx, ACTION_DRIVE)
        // Während der Fahrt hat der Dienst Standort und Lader: „Aktualisieren“ ohne App. Fehlen die Lader noch, holt sie die App.
        val refreshAction = if (driving && WidgetStore.hasStations(ctx)) actionRunCallback<RefreshDrive>() else activity(ctx, ACTION_REFRESH)
        val narrow = width < (if (driving) 460f else 300f)   // „Stand“ braucht dann eine eigene Zeile
        val stand = when {
            snap == null -> if (driving) ctx.getString(R.string.drive_title) else ""
            driving -> ctx.getString(R.string.drive_stand, stand(ctx, snap.time))
            else -> ctx.getString(R.string.widget_stand, stand(ctx, snap.time))
        }
        val here = ctx.getString(if (width < 380f) R.string.shortcut_here_short else R.string.widget_here)
        val rows = ((height - 20f - 36f - (if (compact) 0f else if (narrow) 56f else 40f) - (if (hint) 18f else 0f)) / ROW_DP).toInt().coerceIn(1, 5)
        Column(
            modifier = GlanceModifier.fillMaxSize().appWidgetBackground().cornerRadius(18.dp)
                .background(BG).padding(horizontal = 12.dp, vertical = 10.dp),
        ) {
            // Kopf: Titel und „Aktualisieren“
            Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (compact && driving) stand else ctx.getString(R.string.widget_title),   // flach gibt es keinen Fuß
                    modifier = GlanceModifier.defaultWeight().clickable(open(ctx, null)),
                    style = TextStyle(color = INK, fontSize = 15.sp, fontWeight = FontWeight.Bold),
                    maxLines = 1,
                )
                if (compact && (driving || width >= 480f)) {
                    Pill(drive, driveAction, filled = driving)
                    Spacer(GlanceModifier.width(6.dp))
                }
                if (compact && (!driving || width >= 480f)) {
                    Pill(ctx.getString(R.string.widget_here), open(ctx, "hier"), filled = true)
                    Spacer(GlanceModifier.width(6.dp))
                }
                Pill(ctx.getString(R.string.widget_refresh), refreshAction, filled = false)
            }
            Spacer(GlanceModifier.height(4.dp))

            Box(modifier = GlanceModifier.defaultWeight().fillMaxWidth()) {
                when {
                    snap == null -> Hint(ctx.getString(R.string.widget_empty))
                    snap.list.isEmpty() -> Hint(ctx.getString(R.string.widget_none))
                    // Einfache Spalte statt scrollbarer Liste: Scrollbare Listen zeigen manche Launcher
                    // (z. B. Action Launcher) nicht an, es bleibt dann der alte Inhalt stehen.
                    else -> Column(modifier = GlanceModifier.fillMaxSize()) {
                        snap.list.take(rows).forEach { s -> StationRow(ctx, s) }
                    }
                }
            }

            if (hint) {
                Text(ctx.getString(R.string.widget_at), style = TextStyle(color = INK2, fontSize = 12.sp), maxLines = 1)
            }
            // Fuß: Stand und „Ich bin an einem Lader“
            if (!compact) {
                Spacer(GlanceModifier.height(4.dp))
                val standStyle = TextStyle(color = if (driving) BRAND_TEXT else INK3, fontSize = 11.sp)
                if (narrow) Text(stand, style = standStyle, maxLines = 1)
                Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(if (narrow) "" else stand, modifier = GlanceModifier.defaultWeight(), style = standStyle, maxLines = 1)
                    Pill(drive, driveAction, filled = driving)
                    Spacer(GlanceModifier.width(6.dp))
                    Pill(here, open(ctx, "hier"), filled = !driving)
                }
            }
        }
    }

    @Composable
    private fun StationRow(ctx: Context, s: WidgetStore.Station) {
        Row(
            modifier = GlanceModifier.fillMaxWidth().padding(vertical = 5.dp).clickable(maps(ctx, s.key) ?: open(ctx, "s=" + s.key)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Grün = Durchfahrt; Türkis mit ↩ = ohne Abkoppeln, rangieren nötig (nur mit „Ich rangiere sicher mit Anhänger“)
            Box(
                modifier = GlanceModifier.size(if (s.rang) 14.dp else 12.dp).cornerRadius(7.dp).background(if (s.rang) TURQ else GREEN),
                contentAlignment = Alignment.Center,
            ) {
                if (s.rang) Text("↩", style = TextStyle(color = WHITE, fontSize = 9.sp, fontWeight = FontWeight.Bold), maxLines = 1)
            }
            Spacer(GlanceModifier.width(10.dp))
            Column(modifier = GlanceModifier.defaultWeight()) {
                Text(s.title, style = TextStyle(color = INK, fontSize = 14.sp, fontWeight = FontWeight.Medium), maxLines = 1)
                val price = if (s.price != null) ctx.getString(R.string.widget_price, s.price) else ctx.getString(R.string.widget_price_unknown)
                val sub = listOf(s.city, ctx.getString(R.string.widget_kw, s.kw), price).filter { it.isNotBlank() }.joinToString(" · ")
                Text(sub, style = TextStyle(color = INK2, fontSize = 12.sp), maxLines = 1)
            }
            Spacer(GlanceModifier.width(8.dp))
            // Rechte Spalte: Entfernung in ganzen Kilometern
            Text(km(ctx, s.km), style = TextStyle(color = INK, fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 1)
        }
    }

    @Composable
    private fun Hint(text: String) {
        Text(text, modifier = GlanceModifier.padding(top = 6.dp), style = TextStyle(color = INK2, fontSize = 13.sp))
    }

    @Composable
    private fun Pill(text: String, action: Action, filled: Boolean) {
        Box(
            modifier = GlanceModifier.cornerRadius(14.dp).background(if (filled) BRAND else CHIP)
                .padding(horizontal = 10.dp, vertical = 6.dp).clickable(action),
        ) {
            Text(text, style = TextStyle(color = if (filled) WHITE else BRAND_TEXT, fontSize = 12.sp, fontWeight = FontWeight.Bold), maxLines = 1)
        }
    }

    /** Ganze Kilometer; unter einem halben Kilometer „< 1 km“. */
    private fun km(ctx: Context, km: Double): String =
        if (km < 0.5) ctx.getString(R.string.widget_km_less1) else ctx.getString(R.string.widget_km, Math.round(km).toInt())

    private fun stand(ctx: Context, t: Long): String =
        if (DateUtils.isToday(t)) DateFormat.getTimeFormat(ctx).format(Date(t))
        else DateFormat.getDateFormat(ctx).format(Date(t)) + " " + DateFormat.getTimeFormat(ctx).format(Date(t))

    companion object {
        // Farben wie auf der Website (style.css / app.js), dazu passende Töne für den dunklen Modus.
        private val GREEN = ColorProvider(day = Color(0xFF1F8F4E), night = Color(0xFF3DBE73))
        private val TURQ = ColorProvider(day = Color(0xFF17A7B5), night = Color(0xFF3CC6D3))
        private val BG = ColorProvider(day = Color(0xFFFFFFFF), night = Color(0xFF1D2329))
        private val INK = ColorProvider(day = Color(0xFF1D2329), night = Color(0xFFF1F3F5))
        private val INK2 = ColorProvider(day = Color(0xFF55606B), night = Color(0xFFB4BCC4))
        private val INK3 = ColorProvider(day = Color(0xFF8A949E), night = Color(0xFF8A949E))
        private val BRAND = ColorProvider(day = Color(0xFF0F5F6E), night = Color(0xFF2B8A9C))
        private val BRAND_TEXT = ColorProvider(day = Color(0xFF0F5F6E), night = Color(0xFF8FD3E0))
        private val CHIP = ColorProvider(day = Color(0xFFE6F0F2), night = Color(0xFF2A333B))
        private val WHITE = ColorProvider(day = Color.White, night = Color.White)

        private const val ROW_DP = 46f   // Höhe einer Lader-Zeile

        const val ACTION_REFRESH = "de.gespannlader.app.WIDGET_REFRESH"
        const val ACTION_DRIVE = "de.gespannlader.app.DRIVE_START"
        /** Nicht exportierter Eingang im Manifest (activity-alias): So erkennt MainActivity, dass der Tipp vom Widget kommt. */
        const val ENTRY = "de.gespannlader.app.WidgetEntry"
        private val STAMP = longPreferencesKey("stand")

        /** Alle Widgets neu zeichnen, nachdem die App eine neue Liste gespeichert hat. */
        suspend fun refreshAll(context: Context) {
            val ids = GlanceAppWidgetManager(context).getGlanceIds(NearbyWidget::class.java)
            ids.forEach { id ->
                updateAppWidgetState(context, id) { it[STAMP] = System.currentTimeMillis() }
                NearbyWidget().update(context, id)
            }
        }

        /** Öffnet die App, optional direkt bei #s=… (Station) oder #hier (Ich bin an einem Lader). */
        private fun open(ctx: Context, hash: String?): Action =
            actionStartActivity(
                Intent(Intent.ACTION_VIEW, (MainActivity.START_URL + (hash?.let { "#$it" } ?: "")).toUri(), ctx, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )

        /**
         * Tipp auf einen Lader: Route dorthin in Google Maps (wie „Navi Google“ auf der Website).
         * Die Koordinaten stecken im Stationsschlüssel, z. B. DE-50.9685_11.8550.
         * Ist Google Maps nicht installiert, öffnet Android den Link im Browser.
         */
        private fun maps(ctx: Context, key: String): Action? {
            val (lat, lon) = WidgetStore.position(key) ?: return null
            val url = "https://www.google.com/maps/dir/?api=1&destination=$lat,$lon&travelmode=driving"
            return actionStartActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        private fun activity(ctx: Context, action: String): Action =
            actionStartActivity(Intent(action).setClassName(ctx, ENTRY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

/** „Fahrt beenden“ im Widget. Zeichnet auch dann neu, wenn Android den Fahrt-Modus schon beendet hatte. */
class StopDrive : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        DriveService.stop(context)
        if (!DriveService.running) NearbyWidget.refreshAll(context)   // sonst zeichnet der Dienst beim Beenden
    }
}

/** „Aktualisieren“ im Widget während der Fahrt. War die Fahrt inzwischen vorbei, zeigt das Widget wieder den normalen Stand. */
class RefreshDrive : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        if (!DriveService.updateNow(context)) NearbyWidget.refreshAll(context)
    }
}

class NearbyWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = NearbyWidget()

    /** Letztes Widget entfernt: Der Fahrt-Modus hat keinen Zweck mehr. */
    override fun onDisabled(context: Context) {
        DriveService.stop(context)
        super.onDisabled(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_LOCALE_CHANGED) { super.onReceive(context, intent); return }
        // Handysprache geändert: Die Texte stehen fest im Widget, darum neu zeichnen.
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try { NearbyWidget.refreshAll(context.applicationContext) } catch (e: Exception) { /* beim nächsten Mal */ } finally { pending.finish() }
        }
    }
}
