package de.gespannlader.app

import android.content.Context
import android.content.res.Configuration
import android.location.Location
import androidx.core.os.ConfigurationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Locale

/**
 * Speicher für das Widget „Durchfahrt in der Nähe“: nur die kleine Liste der 5 nächsten grünen (mit „Ich rangiere sicher“ auch türkisen) Lader
 * vom letzten Standort in der App, nur auf diesem Gerät (kein Backup, siehe data_extraction_rules.xml).
 * Österreich ist nie dabei – E-Control-Daten dürfen nicht gespeichert werden.
 */
object WidgetStore {

    /** [rang] = türkis (ohne Abkoppeln, rangieren nötig), sonst grün. Türkis kommt nur, wenn in der App „Ich rangiere sicher mit Anhänger“ an ist. */
    data class Station(val key: String, val title: String, val op: String, val city: String, val kw: Int, val price: Double?, val km: Double, val rang: Boolean = false)

    /** [at] = Standort lag in Österreich (dann zeigt das Widget „Österreich nur in der App“). */
    data class Snapshot(val time: Long, val lat: Double, val lon: Double, val at: Boolean, val list: List<Station>)

    private const val PREFS = "widget"
    private const val KEY = "snapshot"
    private const val KEY_LANG = "lang"
    const val MAX_STATIONS = 20_000
    private val POSITION = Regex("""^[A-Z]{2}-(-?[0-9.]+)_(-?[0-9.]+)$""")
    private val SITE_KEY = Regex("""^[A-Z]{2}-[-0-9.]+_[-0-9.]+$""")

    /** In der App gewählte Sprache ("de"/"en") merken, null = wie das Handy. Gibt true zurück, wenn sie sich geändert hat. */
    fun saveLanguage(context: Context, lang: String?): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getString(KEY_LANG, null) == lang) return false
        prefs.edit().putString(KEY_LANG, lang).apply()
        return true
    }

    /**
     * Context mit der Sprache des Widgets, gleiche Regel wie die Website (LANG in app.js):
     * Wahl in der App, sonst Deutsch auf deutschen Handys und Englisch auf allen anderen.
     */
    fun localized(context: Context): Context {
        val phone = ConfigurationCompat.getLocales(context.resources.configuration)[0] ?: Locale.getDefault()
        val lang = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LANG, null)
            ?: if (phone.language == "de") "de" else "en"
        // Passt die Sprache zum Handy, dessen Region behalten (Datumsformat); sonst UK: Tag vor Monat.
        val locale = if (phone.language == lang) phone else if (lang == "de") Locale.GERMANY else Locale.UK
        val config = Configuration(context.resources.configuration)
        config.setLocale(locale)
        return context.createConfigurationContext(config)
    }

    /** Antwort der Website (window.glNearby) prüfen und speichern. Gibt false zurück, wenn sie unbrauchbar war. */
    fun save(context: Context, lat: Double, lon: Double, answer: JSONObject): Boolean {
        val list = clean(answer, 5) ?: return false
        write(context, lat, lon, answer.optBoolean("at"), list)
        return true
    }

    /** Nur die geprüften Felder übernehmen, nie Österreich. */
    private fun clean(answer: JSONObject, max: Int): JSONArray? {
        val arr = answer.optJSONArray("list") ?: return null
        val list = JSONArray()
        for (i in 0 until minOf(arr.length(), max)) {
            val o = arr.optJSONObject(i) ?: continue
            val key = o.optString("k")
            if (!SITE_KEY.matches(key) || key.startsWith("AT-")) continue
            list.put(
                JSONObject()
                    .put("k", key)
                    .put("t", o.optString("t").take(80))
                    .put("o", o.optString("o").take(80))
                    .put("c", o.optString("c").take(60))
                    .put("kw", o.optInt("kw"))
                    .put("p", if (o.isNull("p")) JSONObject.NULL else o.optDouble("p"))
                    .put("d", o.optDouble("d"))
                    .put("g", if (o.optString("g") == "rangieren") "rangieren" else "ja"),
            )
        }
        return list
    }

    private fun write(context: Context, lat: Double, lon: Double, at: Boolean, list: JSONArray) {
        val snap = JSONObject()
            .put("t", System.currentTimeMillis())
            // Standort nur grob (etwa 100 m), er dient nur dazu, unnötige Neuberechnungen zu sparen.
            .put("la", Math.round(lat * 1000) / 1000.0)
            .put("lo", Math.round(lon * 1000) / 1000.0)
            .put("at", at)
            .put("list", list)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, snap.toString()).apply()
    }

    // ---------- Fahrt-Modus: alle grünen Lader, nur solange die Fahrt läuft ----------

    private fun stationsFile(context: Context) = File(context.noBackupFilesDir, "fahrt.json")

    fun saveStations(context: Context, answer: JSONObject): Boolean {
        val list = clean(answer, MAX_STATIONS) ?: return false
        if (list.length() == 0) return false
        return try { stationsFile(context).writeText(list.toString()); true } catch (e: IOException) { false }
    }

    fun hasStations(context: Context) = stationsFile(context).exists()

    fun clearStations(context: Context) { stationsFile(context).delete() }

    /** Die 5 nächsten gespeicherten Lader (Luftlinie) zu diesem Standort ins Widget schreiben. */
    fun saveNearest(context: Context, lat: Double, lon: Double): Boolean {
        val all = try { JSONArray(stationsFile(context).readText()) } catch (e: Exception) { return false }
        val d = FloatArray(1)
        val near = (0 until all.length()).mapNotNull { i ->
            val s = all.getJSONObject(i)
            val (la, lo) = position(s.getString("k")) ?: return@mapNotNull null
            Location.distanceBetween(lat, lon, la, lo, d)
            s.put("d", Math.round(d[0] / 100.0) / 10.0)
        }.sortedBy { it.getDouble("d") }.take(5)
        // Wie AT_BOX in app.js: Rechteck um Österreich, reicht bis München. Der Hinweis stimmt dort trotzdem.
        val at = lat in 46.37..49.03 && lon in 9.53..17.17
        write(context, lat, lon, at, JSONArray(near))
        return true
    }

    // ---------- Android Auto (nur mit dem Bauschalter AUTO, siehe AUTO.md): eigene Liste, bleibt auch ohne Fahrt liegen ----------

    /** Bei jeder Änderung am Aufbau der Datei hochzählen, AutoList liest nur die eigene Fassung. */
    const val AUTO_VERSION = 1
    private const val DAY_MS = 24 * 60 * 60_000L

    fun autoFile(context: Context) = File(context.noBackupFilesDir, "auto-lader.json")

    /** Höchstens einmal am Tag neu holen (auch wenn die Datei fehlt oder ihr Datum in der Zukunft liegt). */
    fun autoListDue(context: Context) = System.currentTimeMillis() - autoFile(context).lastModified() !in 0 until DAY_MS

    /** Alle Lader der Website speichern. [time] = wann die Seite geladen wurde, so alt sind die Bewertungen. false = unbrauchbar. */
    fun saveForAuto(context: Context, answer: JSONObject, time: Long): Boolean {
        val list = clean(answer, MAX_STATIONS) ?: return false
        if (list.length() == 0) return false
        // Erst daneben schreiben, dann umbenennen: Das Auto liest nie eine halbe Datei.
        val file = autoFile(context)
        val part = File(file.path + ".neu")
        return try {
            part.writeText(JSONObject().put("v", AUTO_VERSION).put("t", time).put("list", list).toString())
            part.renameTo(file)
        } catch (e: IOException) { part.delete(); false }
    }

    /** Die Koordinaten stecken im Stationsschlüssel, z. B. DE-50.9685_11.8550. */
    fun position(key: String): Pair<Double, Double>? {
        val (la, lo) = POSITION.find(key)?.destructured ?: return null
        return (la.toDoubleOrNull() ?: return null) to (lo.toDoubleOrNull() ?: return null)
    }

    fun load(context: Context): Snapshot? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return null
        return try {
            val o = JSONObject(raw)
            val arr = o.getJSONArray("list")
            val list = (0 until arr.length()).map { i ->
                val s = arr.getJSONObject(i)
                Station(
                    key = s.getString("k"), title = s.optString("t"), op = s.optString("o"), city = s.optString("c"),
                    kw = s.optInt("kw"), price = if (s.isNull("p")) null else s.optDouble("p").takeIf { !it.isNaN() },
                    km = s.optDouble("d"),
                    rang = s.optString("g") == "rangieren",
                )
            }
            Snapshot(o.getLong("t"), o.getDouble("la"), o.getDouble("lo"), o.optBoolean("at"), list)
        } catch (e: Exception) { android.util.Log.w("GLWidget", "load failed", e); null }
    }
}
