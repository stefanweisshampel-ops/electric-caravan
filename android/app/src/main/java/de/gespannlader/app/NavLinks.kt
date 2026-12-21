package de.gespannlader.app

import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale

/**
 * Ortsangaben für Navi-Apps. Jeder Link enthält genau eine Position in Dezimalgrad mit Punkt und 5 Nachkommastellen,
 * nie Grad/Minuten/Sekunden und nie Begleittext: Apps wie OsmAnd lesen sonst einen falschen Ort heraus.
 */
object NavLinks {

    class Target(val lat: Double, val lon: Double, val name: String) {
        private val pos = String.format(Locale.ROOT, "%.5f,%.5f", lat, lon)
        private val label = if (name.isBlank()) "" else "(" + encode(name) + ")"

        /** Für „Navigieren“: geo:LAT,LNG?q=LAT,LNG(Name) */
        val geo = "geo:$pos?q=$pos$label"
        /** Für Apps, die nur geteilten Text annehmen */
        val search = "https://www.google.com/maps/search/?api=1&query=$pos"

        /** Für „Andere App …“: nur die Koordinaten. OsmAnd liest sie richtig, aus geteilten Google-Links aber einen falschen Ort. */
        val coordinates = pos.replace(",", ", ")

        // Nur für das Testmenü
        val geoPlain = "geo:$pos"
        val geoZero = "geo:0,0?q=$pos$label"
        val directions = "https://www.google.com/maps/dir/?api=1&destination=$pos"
    }

    private val GEO = Regex("""^geo:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)(?:\?q=[^(]*(?:\((.*)\))?)?$""", RegexOption.IGNORE_CASE)

    /** Liest den geo:-Link der Website; null, wenn es keiner ist. */
    fun parse(link: String): Target? {
        val m = GEO.find(link) ?: return null
        val lat = m.groupValues[1].toDoubleOrNull() ?: return null
        val lon = m.groupValues[2].toDoubleOrNull() ?: return null
        if (lat !in -90.0..90.0 || lon !in -180.0..180.0) return null
        // Klammern begrenzen den Namen im Link, im Namen selbst stören sie
        val name = decode(m.groupValues[3]).replace(Regex("""[()\s]+"""), " ").trim()
        return Target(lat, lon, name)
    }

    private fun encode(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    private fun decode(s: String) = try {
        URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")
    } catch (e: IllegalArgumentException) { s }
}
