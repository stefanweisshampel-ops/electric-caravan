package de.gespannlader.app

import android.content.Context
import android.content.res.Configuration
import androidx.core.os.ConfigurationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Speicher für das Widget „Durchfahrt in der Nähe“: nur die kleine Liste der 5 nächsten grünen Lader
 * vom letzten Standort in der App, nur auf diesem Gerät (kein Backup, siehe data_extraction_rules.xml).
 * Österreich ist nie dabei – E-Control-Daten dürfen nicht gespeichert werden.
 */
object WidgetStore {

    data class Station(val key: String, val title: String, val op: String, val city: String, val kw: Int, val price: Double?, val km: Double)

    /** [at] = Standort lag in Österreich (dann zeigt das Widget „Österreich nur in der App“). */
    data class Snapshot(val time: Long, val lat: Double, val lon: Double, val at: Boolean, val list: List<Station>)

    private const val PREFS = "widget"
    private const val KEY = "snapshot"
    private const val KEY_LANG = "lang"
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
        val arr = answer.optJSONArray("list") ?: return false
        val list = JSONArray()
        for (i in 0 until minOf(arr.length(), 5)) {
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
                    .put("d", o.optDouble("d")),
            )
        }
        val snap = JSONObject()
            .put("t", System.currentTimeMillis())
            // Standort nur grob (etwa 100 m), er dient nur dazu, unnötige Neuberechnungen zu sparen.
            .put("la", Math.round(lat * 1000) / 1000.0)
            .put("lo", Math.round(lon * 1000) / 1000.0)
            .put("at", answer.optBoolean("at"))
            .put("list", list)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, snap.toString()).apply()
        return true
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
                )
            }
            Snapshot(o.getLong("t"), o.getDouble("la"), o.getDouble("lo"), o.optBoolean("at"), list)
        } catch (e: Exception) { android.util.Log.w("GLWidget", "load failed", e); null }
    }
}
