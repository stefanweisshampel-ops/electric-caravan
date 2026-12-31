package de.gespannlader.app.auto

import de.gespannlader.app.DriveRules
import de.gespannlader.app.DriveRules.Fix
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max

/**
 * Wo ist das Auto und wohin fährt es? Ohne Android-Teile (getestet in TrackTest). Zeiten in Millisekunden seit dem Einschalten
 * des Handys. Positionen stehen nur hier im Arbeitsspeicher.
 *
 * - Die Richtung ergibt sich aus der Strecke: mindestens 300 m und 15 km/h. Rangieren und Zurücksetzen ändern sie darum nicht.
 * - Ohne neue Bewegung gilt sie 10 Minuten weiter (Ampel, kurze Pause). Im Stau verlängert auch langsames Fahren sie.
 * - Ungenaue oder unmöglich schnelle Positionen zählen erst, wenn die nächste sie bestätigt.
 */
class Track {
    /** Letzte Position, der man trauen kann. null = noch keine. */
    var position: Fix? = null
        private set

    private var heading: Double? = null
    private var headingTime = 0L
    private var pending: Fix? = null
    private val recent = ArrayDeque<Fix>()

    /** Beste bekannte Position: Vor der ersten sicheren zählt auch eine ungenaue, damit die Liste nicht leer bleibt. */
    val estimate: Fix? get() = position ?: pending

    /** Fahrtrichtung in Grad (0 = Norden, 90 = Osten), null = unbekannt oder zu lange gestanden. */
    fun heading(now: Long): Double? = heading?.takeIf { now - headingTime <= KEEP_MS }

    fun onFix(fix: Fix) {
        val last = position
        val waiting = pending
        if (fix.time <= maxOf(last?.time ?: Long.MIN_VALUE, waiting?.time ?: Long.MIN_VALUE)) return   // kam zu spät

        val fits = last == null || possible(last, fix)
        if (fits && fix.accuracy <= PRECISE_M) { pending = null; accept(fix); return }
        if (waiting == null || !possible(waiting, fix)) { pending = fix; return }
        // Zwei Positionen hintereinander passen zusammen: glauben. Weit weg von vorher (z. B. Fähre, Autozug) beginnt alles neu.
        pending = null
        if (!fits) { recent.clear(); heading = null; accept(waiting) }
        accept(fix)
    }

    private fun accept(fix: Fix) {
        position = fix
        recent.addLast(fix)
        while (fix.time - recent.first().time > WINDOW_MS) recent.removeFirst()

        // Von der jüngsten Position aus, die weit genug weg ist. Bei ungenauen Positionen muss die Strecke länger sein.
        val from = recent.lastOrNull { DriveRules.meters(it, fix) >= max(MIN_M, 2 * (it.accuracy + fix.accuracy)) } ?: return
        val direction = bearing(from.lat, from.lon, fix.lat, fix.lon)
        val old = heading(fix.time)
        if (kmh(from, fix) >= MIN_KMH) heading = direction
        else if (old == null || angle(old, direction) > 90) return   // langsam: nur die bisherige Richtung verlängern
        // Zeit der letzten echten Bewegung, nicht „jetzt“: Sonst würde Stehen die Richtung verlängern.
        headingTime = max(headingTime, movedAt(fix))
    }

    /** Seit wann steht das Auto an dieser Stelle? In Bewegung ist das die neue Position selbst. */
    private fun movedAt(fix: Fix): Long {
        val gone = recent.lastOrNull { DriveRules.meters(it, fix) > STILL_M + it.accuracy + fix.accuracy } ?: return fix.time
        return recent.first { it.time > gone.time }.time
    }

    private fun possible(a: Fix, b: Fix) =
        DriveRules.meters(a, b) - a.accuracy - b.accuracy <= MAX_KMH / 3.6 * (b.time - a.time) / 1000.0

    private fun kmh(a: Fix, b: Fix) = DriveRules.meters(a, b) / ((b.time - a.time) / 1000.0) * 3.6

    companion object {
        private const val PRECISE_M = 100.0
        private const val MIN_M = 300.0
        private const val STILL_M = 30.0
        private const val MIN_KMH = 15.0
        private const val MAX_KMH = 250.0
        private const val WINDOW_MS = 10 * 60_000L
        const val KEEP_MS = 10 * 60_000L

        /** Himmelsrichtung von a nach b in Grad, 0 bis unter 360. */
        fun bearing(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
            val east = (bLon - aLon) * cos((aLat + bLat) / 2 * PI / 180)
            return (atan2(east, bLat - aLat) * 180 / PI + 360) % 360
        }

        /** Winkel zwischen zwei Richtungen, 0 bis 180 (359° und 1° liegen 2° auseinander). */
        fun angle(a: Double, b: Double): Double = abs((a - b + 540).mod(360.0) - 180)
    }
}
