package de.gespannlader.app.auto

import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Lader für die Auto-Ansicht sortieren, ohne Android-Teile (getestet in AutoSortTest). Grün und Türkis zählen gleich.
 * Alles ist Luftlinie: Ob ein Lader mit dem Akku erreichbar ist, weiß die App nicht.
 */
object AutoSort {
    /** [ahead]: true = in Fahrtrichtung, false = nicht in Fahrtrichtung, null = Richtung unbekannt. */
    data class Hit(val station: AutoStation, val km: Double, val ahead: Boolean?)

    /** So weit darf ein Lader links oder rechts der Fahrtrichtung liegen. */
    const val AHEAD_DEG = 75.0
    /** Näher dran sagt die Himmelsrichtung nichts mehr aus: Man ist praktisch da. */
    const val HERE_KM = 0.3

    /**
     * Zuerst die Lader in Fahrtrichtung, dann die übrigen, jeweils nach Entfernung. Ohne [heading] nur nach Entfernung.
     * Der nächste Lader überhaupt ist immer dabei, notfalls auf dem letzten Platz: Bei leerem Akku hilft er mehr als einer weit voraus.
     */
    fun nearest(stations: List<AutoStation>, lat: Double, lon: Double, heading: Double?, max: Int): List<Hit> {
        val hits = stations.map { s ->
            val km = km(lat, lon, s.lat, s.lon)
            Hit(s, km, heading?.let { km <= HERE_KM || Track.angle(it, Track.bearing(lat, lon, s.lat, s.lon)) <= AHEAD_DEG })
        }
        val top = hits.sortedWith(compareBy({ it.ahead == false }, { it.km }, { it.station.key })).take(max)
        val closest = hits.minByOrNull { it.km } ?: return top
        return if (max < 2 || top.any { it.km <= closest.km }) top else top.dropLast(1) + closest
    }

    /** Luftlinie in Kilometern (Haversine), auch für lange Strecken genau genug. */
    fun km(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
        val r = PI / 180
        val h = sin((bLat - aLat) * r / 2).pow(2) + cos(aLat * r) * cos(bLat * r) * sin((bLon - aLon) * r / 2).pow(2)
        return 2 * 6371.0 * asin(sqrt(min(1.0, h)))
    }
}
