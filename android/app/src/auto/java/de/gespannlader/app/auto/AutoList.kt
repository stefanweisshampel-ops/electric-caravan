package de.gespannlader.app.auto

import de.gespannlader.app.WidgetStore
import org.json.JSONObject

/** Ein Lader für die Auto-Ansicht. [rang] = türkis (ohne Abkoppeln, rangieren nötig), sonst grün. Die Bewertung kommt fertig von der Website. */
data class AutoStation(
    val key: String, val title: String, val op: String, val city: String, val kw: Int, val price: Double?,
    val lat: Double, val lon: Double, val rang: Boolean,
)

/** Die Lader-Liste für das Auto mit ihrem Stand ([time], Uhrzeit des Handys in Millisekunden). */
data class AutoList(val time: Long, val stations: List<AutoStation>) {
    companion object {
        /** Danach gilt die Liste als veraltet: Ein grüner Lader kann inzwischen rot oder schwarz sein. */
        const val MAX_AGE_MS = 7 * 24 * 60 * 60_000L
        /** So weit darf der Stand in der Zukunft liegen (Uhr leicht verstellt), mehr nicht. */
        const val CLOCK_SLACK_MS = 5 * 60_000L

        /**
         * Datei prüfen und lesen (geschrieben von WidgetStore.saveForAuto). null = keine brauchbaren Daten: fehlt, kaputt, leer,
         * andere Fassung, zu alt oder Datum in der Zukunft. Einzelne unbrauchbare Einträge und Österreich fallen weg.
         */
        fun parse(text: String?, now: Long): AutoList? = try {
            val o = JSONObject(text ?: "")
            val time = o.getLong("t")
            if (o.getInt("v") != WidgetStore.AUTO_VERSION || now - time !in -CLOCK_SLACK_MS..MAX_AGE_MS) null
            else {
                val arr = o.getJSONArray("list")
                val list = (0 until arr.length()).mapNotNull { station(arr.optJSONObject(it)) }
                if (list.isEmpty()) null else AutoList(time, list)
            }
        } catch (e: Exception) { null }

        private fun station(o: JSONObject?): AutoStation? {
            val key = o?.optString("k") ?: return null
            if (key.startsWith("AT-")) return null   // E-Control-Daten nie im Auto
            val (lat, lon) = WidgetStore.position(key) ?: return null
            if (lat !in -90.0..90.0 || lon !in -180.0..180.0) return null
            // Unbekannte Stufe: lieber weglassen als grün zeigen
            val rang = when (o.optString("g")) { "ja" -> false; "rangieren" -> true; else -> return null }
            return AutoStation(
                key = key, title = o.optString("t"), op = o.optString("o"), city = o.optString("c"),
                kw = o.optInt("kw"), price = o.optDouble("p").takeIf { it.isFinite() && it > 0 },
                lat = lat, lon = lon, rang = rang,
            )
        }
    }
}
