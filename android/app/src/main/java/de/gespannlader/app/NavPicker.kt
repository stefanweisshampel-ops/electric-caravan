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
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.TextView
import android.widget.Toast
import androidx.core.net.toUri
import java.text.Collator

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

    private class Entry(val label: String, val icon: Drawable?, val intent: Intent)

    fun show(activity: Activity, target: NavLinks.Target) {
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
        val entries = apps + other

        AlertDialog.Builder(activity)
            .setTitle(R.string.nav_chooser)
            .setAdapter(Entries(activity, entries)) { _, i -> start(activity, entries[i].intent) }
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

    private fun entry(pm: PackageManager, r: ResolveInfo, intent: Intent): Entry {
        val app = r.activityInfo.applicationInfo
        return Entry(
            app.loadLabel(pm).toString(), app.loadIcon(pm),
            Intent(intent).setClassName(r.activityInfo.packageName, r.activityInfo.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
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
            return row
        }
    }
}
