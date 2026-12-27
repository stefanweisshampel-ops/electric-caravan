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

    /** Ganze Route der Routenplanung. points: Start, Zwischenziele, Ziel; link öffnet sie in Google Maps. */
    class Route(val link: String, private val points: List<Pair<Double, Double>>) {
        private val stops = points.size - 2

        /** Nummer des Ziels; 0 ist der Start, dazwischen liegen die Ladestopps */
        val last = points.lastIndex

        fun target(i: Int) = Target(points[i].first, points[i].second, "")

        /** Nächster Halt nach dem Start, für Apps, die nur ein Ziel kennen */
        val next = target(1)

        /** Start, Ziel und mindestens ein Zwischenziel: Nur dann gibt es „alle Stopps“ und „nur bis zum nächsten Halt“. */
        val hasStops = stops > 0

        /** GPX-Datei mit allen Punkten in Reihenfolge, für Apps wie OsmAnd */
        fun gpx(start: String, stop: String, end: String): String = buildString {
            append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
            append("<gpx version=\"1.1\" creator=\"Gespann-Lader\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n<rte><name>Gespann-Lader</name>\n")
            points.forEachIndexed { i, (lat, lon) ->
                val name = if (i == 0) start else if (i == points.lastIndex) end else "$stop $i"
                append(String.format(Locale.ROOT, "<rtept lat=\"%.5f\" lon=\"%.5f\"><name>%s</name></rtept>\n", lat, lon, name))
            }
            append("</rte>\n</gpx>\n")
        }
    }

    private const val DIR = "https://www.google.com/maps/dir/?api=1&"

    /** Liest den Link „Ganze Route navigieren“ der Website; null, wenn es keiner ist. */
    fun parseRoute(link: String): Route? {
        if (!link.startsWith(DIR)) return null
        val q = link.removePrefix(DIR).split("&").associate { it.substringBefore("=") to decode(it.substringAfter("=", "")) }
        val texts = listOf(q["origin"] ?: return null) + q["waypoints"].orEmpty().split("|").filter { it.isNotEmpty() } +
            (q["destination"] ?: return null)
        val points = texts.map { point(it) ?: return null }
        return Route(link, points)
    }

    private fun point(text: String): Pair<Double, Double>? {
        val lat = text.substringBefore(",").toDoubleOrNull() ?: return null
        val lon = text.substringAfter(",", "").toDoubleOrNull() ?: return null
        return if (lat in -90.0..90.0 && lon in -180.0..180.0) lat to lon else null
    }

    private fun encode(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    private fun decode(s: String) = try {
        URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")
    } catch (e: IllegalArgumentException) { s }
}
