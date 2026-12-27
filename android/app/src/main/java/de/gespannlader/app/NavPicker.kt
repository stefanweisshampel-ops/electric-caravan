package de.gespannlader.app

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.drawable.Drawable
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import java.io.File
import java.text.Collator
import java.util.UUID

/**
 * Auswahl „Navigieren mit“: Apps, die geo:-Links öffnen, und Karten-/Auto-Apps, die nur geteilten Text annehmen
 * (z. B. Volkswagen), in einer Liste. Jede App bekommt nur das Format, das sie versteht.
 * „Andere App …“ teilt nur die Koordinaten, ohne Google-Link: Google Maps steht ohnehin oben in der Liste.
 * Eigene Liste statt Android-Auswahl, weil Android 16 dort keine Zusatzeinträge mehr anzeigt.
 */
object NavPicker {

    /** Apps der Autohersteller und Garmin (Anfang des Paketnamens). Gezeigt werden sie nur, wenn sie geteilten Text annehmen. */
    private val CAR_APPS = listOf(
        "com.volkswagen.", "cz.skodaauto.", "com.cupra.", "com.seat.", "de.myaudi.", "com.porsche.", "de.bmw.",
        "com.daimler.", "com.hyundai.", "com.kia.", "com.polestar.", "com.teslamotors.", "com.garmin.",
    )

    /** note: zweite, kleine Zeile – bei Routen, was die App bekommt. steps: führt Stopp für Stopp (RouteSteps). */
    private class Entry(val label: String, val icon: Drawable?, val intent: Intent, val note: String? = null, val steps: Boolean = false)

    private const val MAPS = "com.google.android.apps.maps"
    private const val GPX = "application/gpx+xml"

    fun show(activity: Activity, target: NavLinks.Target) = dialog(activity, targetEntries(activity, target))

    /**
     * Ganze Route: oben die Apps, die alle Stopps bekommen (Google Maps per Link, andere als GPX-Datei), darunter die
     * Apps für ein einzelnes Ziel. Die führt [stepByStep] von Halt zu Halt. Gestartet wird nichts von selbst.
     */
    fun showRoute(activity: Activity, route: NavLinks.Route, stepByStep: (app: ComponentName, send: Boolean) -> Unit) {
        if (!route.hasStops) {
            dialog(activity, targetEntries(activity, route.next)) { RouteSteps.end(activity); start(activity, it.intent) }
            return
        }
        val pm = activity.packageManager
        val all = activity.getString(R.string.nav_route_all)

        val maps = view(route.link)
        val mapsApp = appsFor(pm, maps).firstOrNull { it.activityInfo.packageName == MAPS }
        val entries = mutableListOf(
            if (mapsApp != null) entry(pm, mapsApp, maps, all) else Entry("Google Maps", null, maps, all),
        )
        entries += gpxEntries(activity, route)
        val full = entries.map { it.intent.component?.packageName }.toSet()

        val next = activity.getString(R.string.nav_route_next)
        entries += targetEntries(activity, route.next)
            .filter { it.intent.component?.packageName.let { p -> p == null || p !in full } }
            .map {
                // „Andere App …“ öffnet noch eine Auswahl: Welche App es wird, ist nicht bekannt, also nur der nächste Halt
                if (it.intent.component == null) Entry(it.label, it.icon, it.intent, activity.getString(R.string.nav_route_once))
                else Entry(it.label, it.icon, it.intent, next, steps = true)
            }
        entries += Entry(
            activity.getString(R.string.nav_route_share), activity.getDrawable(android.R.drawable.ic_menu_share),
            chooser(activity, text(route.link)), all,
        )
        dialog(activity, entries) { e ->
            if (e.steps) stepByStep(e.intent.component!!, e.intent.action == Intent.ACTION_SEND)
            else { RouteSteps.end(activity); start(activity, e.intent) }   // eine alte Benachrichtigung passt nicht mehr
        }
    }

    /**
     * Apps, die GPX-Dateien öffnen. Jedes Mal eine neue Adresse, die alte Datei wird gelöscht: So kann eine App mit
     * Leserecht auf eine frühere Route keine spätere lesen. Der Dateiname bleibt, OsmAnd zeigt ihn an.
     */
    private fun gpxEntries(activity: Activity, route: NavLinks.Route): List<Entry> = try {
        val all = File(activity.cacheDir, "route").apply { deleteRecursively() }
        val file = File(File(all, UUID.randomUUID().toString()).apply { mkdirs() }, "gespann-lader.gpx")
        file.writeText(route.gpx(
            activity.getString(R.string.nav_gpx_start), activity.getString(R.string.nav_gpx_stop), activity.getString(R.string.nav_gpx_end),
        ))
        val uri = FileProvider.getUriForFile(activity, activity.packageName + ".route", file)
        val open = Intent(Intent.ACTION_VIEW).setDataAndType(uri, GPX).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val note = activity.getString(R.string.nav_route_gpx)
        appsFor(activity.packageManager, open).filter { it.activityInfo.packageName != MAPS }
            .map { entry(activity.packageManager, it, open, note) }
    } catch (e: java.io.IOException) { emptyList() }

    private fun targetEntries(activity: Activity, target: NavLinks.Target): List<Entry> {
        val pm = activity.packageManager
        val geo = view(target.geo)
        val send = text(target.search)
        val geoApps = appsFor(pm, geo)
        val known = geoApps.map { it.activityInfo.packageName }.toSet()
        val shareApps = appsFor(pm, send).filter { it.activityInfo.packageName !in known && isNavApp(it.activityInfo.applicationInfo) }

        val byName = Collator.getInstance()
        val apps = (geoApps.map { entry(pm, it, geo) } + shareApps.map { entry(pm, it, send) })
            .sortedWith { a, b -> byName.compare(a.label, b.label) }
        // Apps mit geo: dort ausblenden, sie bekommen oben das bessere Format
        val coordinates = text(target.coordinates)
        val hidden = allFor(pm, coordinates).filter { it.activityInfo.packageName in known }
            .map { ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
        val other = Entry(
            activity.getString(R.string.nav_other), activity.getDrawable(android.R.drawable.ic_menu_share),
            chooser(activity, coordinates, hidden),
        )
        return apps + other
    }

    private fun dialog(activity: Activity, entries: List<Entry>, pick: (Entry) -> Unit = { start(activity, it.intent) }) {
        AlertDialog.Builder(activity)
            .setTitle(R.string.nav_chooser)
            .setAdapter(Entries(activity, entries)) { _, i -> pick(entries[i]) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /**
     * Für „Station teilen“: alle Ziele für [send], die ein Navi sein können. Sie werden dort ausgeblendet, weil sie den
     * geteilten Text falsch lesen; sie stehen unter „Navigieren“. Messenger wie Threema öffnen auch geo:-Links,
     * nehmen aber anders als Navi-Apps Bilder an und bleiben beim Teilen sichtbar.
     */
    fun navTargets(pm: PackageManager, send: Intent): List<ComponentName> {
        val geo = packages(pm, view("geo:0,0?q=0,0"))
        val messengers = packages(pm, Intent(Intent.ACTION_SEND).setType("image/jpeg"))
        return allFor(pm, send).map { it.activityInfo }
            .filter { isNavApp(it.applicationInfo) || (it.packageName in geo && it.packageName !in messengers) }
            .map { ComponentName(it.packageName, it.name) }
    }

    private fun packages(pm: PackageManager, intent: Intent) = allFor(pm, intent).map { it.activityInfo.packageName }.toSet()

    /** Testmenü (nur mit BuildConfig.TEST_MENU): vier Formate, damit Tester melden können, was ihre Navi-App versteht. */
    fun showTestMenu(activity: Activity, target: NavLinks.Target) {
        val formats = listOf(
            "a) geo:LAT,LNG" to view(target.geoPlain),
            "b) geo:0,0?q=LAT,LNG(Name)" to view(target.geoZero),
            "c) Google Maps search" to text(target.search),
            "d) Google Maps dir" to text(target.directions),
        )
        val pad = dp(activity, 24)
        val note = TextView(activity).apply { setText(R.string.nav_test_note); setPadding(pad, dp(activity, 8), pad, dp(activity, 16)) }
        AlertDialog.Builder(activity)
            .setTitle(R.string.nav_test_title)
            .setItems(formats.map { it.first }.toTypedArray()) { _, i -> start(activity, chooser(activity, formats[i].second)) }
            .setView(note)
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun view(link: String) = Intent(Intent.ACTION_VIEW, link.toUri())

    private fun text(link: String) = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)

    private fun chooser(activity: Activity, intent: Intent, hidden: List<ComponentName> = emptyList()): Intent =
        Intent.createChooser(intent, activity.getString(R.string.nav_chooser))
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, (hidden + ComponentName(activity, MainActivity::class.java)).toTypedArray())

    /** Alle Apps für diese Absicht, jede nur einmal, ohne Gespann-Lader selbst (auch nicht die Testversion daneben). */
    private fun appsFor(pm: PackageManager, intent: Intent): List<ResolveInfo> =
        allFor(pm, intent)
            .filter { it.activityInfo.exported && !it.activityInfo.packageName.startsWith("de.gespannlader.app") }
            .distinctBy { it.activityInfo.packageName }

    @Suppress("DEPRECATION")
    private fun allFor(pm: PackageManager, intent: Intent): List<ResolveInfo> =
        pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)

    private fun isNavApp(app: ApplicationInfo): Boolean =
        CAR_APPS.any { app.packageName.startsWith(it) } ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && app.category == ApplicationInfo.CATEGORY_MAPS)

    private fun entry(pm: PackageManager, r: ResolveInfo, intent: Intent, note: String? = null): Entry {
        val app = r.activityInfo.applicationInfo
        return Entry(
            app.loadLabel(pm).toString(), app.loadIcon(pm),
            Intent(intent).setClassName(r.activityInfo.packageName, r.activityInfo.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            note,
        )
    }

    private fun start(activity: Activity, intent: Intent) {
        try {
            activity.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(activity, R.string.no_app_for_link, Toast.LENGTH_SHORT).show()
        } catch (e: SecurityException) {
            Toast.makeText(activity, R.string.no_app_for_link, Toast.LENGTH_SHORT).show()
        }
    }

    private fun dp(activity: Activity, n: Int) = (n * activity.resources.displayMetrics.density).toInt()

    /** Zeile mit App-Symbol und Name */
    private class Entries(private val activity: Activity, private val items: List<Entry>) :
        ArrayAdapter<String>(activity, android.R.layout.simple_list_item_1, items.map { it.label }) {
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = super.getView(position, convertView, parent) as TextView
            val size = dp(activity, 36)
            val icon = items[position].icon?.apply { setBounds(0, 0, size, size) }
            row.setCompoundDrawablesRelative(icon, null, null, null)
            row.compoundDrawablePadding = dp(activity, 16)
            row.gravity = Gravity.CENTER_VERTICAL
            items[position].note?.let { note ->
                val label = items[position].label
                row.text = SpannableString("$label\n$note").apply {
                    setSpan(RelativeSizeSpan(0.8f), label.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    setSpan(ForegroundColorSpan(row.currentTextColor and 0x00FFFFFF or (0x99 shl 24)), label.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            } ?: run { row.text = items[position].label }  // Zeilen werden wiederverwendet
            return row
        }
    }
}
