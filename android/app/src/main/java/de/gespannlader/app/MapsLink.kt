package de.gespannlader.app

import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder

/**
 * Ort aus einem geteilten Text (z. B. „Teilen“ in Google Maps) erkennen:
 * geo:-Links, Google-Maps-Adressen mit Koordinaten und Kurzlinks (maps.app.goo.gl).
 * Kurzlinks werden nur aufgelöst, um die Koordinaten zu bekommen: ohne Cookies (es ist kein Cookie-Speicher
 * eingerichtet), ohne Seiteninhalt,
 * nur die Weiterleitungen von Google selbst werden gelesen.
 */
object MapsLink {

    data class Place(val lat: Double, val lon: Double)

    // Reihenfolge = Verlässlichkeit: !3d…!4d… ist der Ort selbst, @… nur die Kartenmitte.
    private val PATTERNS = listOf(
        Regex("""!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)"""),
        Regex("""geo:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)"""),
        Regex("""[?&](?:q|query|ll|destination|daddr|center|sll)=(-?\d{1,2}\.\d+)\s*(?:,|%2C)\s*(-?\d{1,3}\.\d+)""", RegexOption.IGNORE_CASE),
        Regex("""@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)"""),
    )
    private val SHORT = Regex("""https://(?:maps\.app\.goo\.gl|goo\.gl/maps)/[A-Za-z0-9_\-/?=&.]+""")
    private val GOOGLE_HOST = Regex("""^(?:[a-z0-9-]+\.)*(?:google\.[a-z.]{2,6}|goo\.gl|app\.goo\.gl)$""")

    /** Koordinaten direkt im Text (auch URL-kodiert, z. B. in einem continue=-Parameter). */
    fun coords(text: String): Place? {
        val variants = listOf(text, decode(text), decode(decode(text)))
        for (p in PATTERNS) for (t in variants) {
            p.find(t)?.let { m ->
                val la = m.groupValues[1].toDoubleOrNull() ?: return@let
                val lo = m.groupValues[2].toDoubleOrNull() ?: return@let
                if (la in -90.0..90.0 && lo in -180.0..180.0 && !(la == 0.0 && lo == 0.0)) return Place(la, lo)
            }
        }
        return null
    }

    fun shortLink(text: String): String? = SHORT.find(text)?.value

    /**
     * Kurzlink auflösen (blockiert – nicht im Haupt-Thread aufrufen). Folgt höchstens 6 Weiterleitungen,
     * nur zu Google-Adressen, und sucht in jeder Zieladresse nach Koordinaten.
     * Gibt außerdem den Ortsnamen aus /maps/place/<Name>/ zurück, falls keine Koordinaten drinstehen.
     */
    fun resolve(start: String): Pair<Place?, String?> {
        var url = start
        var name: String? = null
        repeat(6) {
            val u = try { URL(url) } catch (e: Exception) { return null to name }
            if (u.protocol != "https" || !GOOGLE_HOST.matches(u.host.lowercase())) return null to name
            val c = (u.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Accept-Language", "de")
            }
            val next = try { c.responseCode; c.getHeaderField("Location") } catch (e: Exception) { null } finally { c.disconnect() }
            if (next == null) return null to name
            coords(next)?.let { return it to name }
            name = name ?: placeName(next)
            url = if (next.startsWith("/")) "https://${u.host}$next" else next
        }
        return null to name
    }

    /** „EnBW Ladestation“ aus …/maps/place/EnBW+Ladestation/… */
    private fun placeName(url: String): String? =
        Regex("""/maps/place/([^/@?]+)""").find(decode(url))?.groupValues?.get(1)?.replace('+', ' ')?.trim()?.takeIf { it.length >= 2 }

    /** Erste Zeile des geteilten Texts ohne Link, z. B. der Name des Ortes. */
    fun textName(text: String): String? =
        text.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.contains("://") && !it.startsWith("geo:") }?.take(80)

    private fun decode(s: String): String = try { URLDecoder.decode(s, "UTF-8") } catch (e: Exception) { s }
}
