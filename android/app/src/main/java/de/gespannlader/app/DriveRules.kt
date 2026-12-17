package de.gespannlader.app

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot

/**
 * Regeln des Fahrt-Modus, ohne Android-Teile (getestet in DriveRulesTest). Alle Zeiten in Millisekunden seit dem
 * Einschalten des Handys. Positionen stehen nur hier im Arbeitsspeicher und sind nach der Fahrt weg.
 *
 * - Widget aktualisieren: nach 5 Minuten ODER 3 km (Luftlinie seit der letzten Aktualisierung), bei jedem Tempo.
 * - Ende: 20 Minuten lang nicht schneller als 25 km/h (Pause, Ankunft) oder nach 6 Stunden.
 */
class DriveRules(private val start: Long, val timing: Timing = Timing.NORMAL) {

    data class Timing(val updateMs: Long, val idleMs: Long, val maxMs: Long, val fixMs: Long) {
        companion object {
            private const val MIN = 60_000L
            val NORMAL = Timing(updateMs = 5 * MIN, idleMs = 20 * MIN, maxMs = 360 * MIN, fixMs = MIN)
            /** Nur Debug-Version: zum Testen am Schreibtisch. */
            val FAST = Timing(updateMs = 20_000, idleMs = 2 * MIN, maxMs = 10 * MIN, fixMs = 10_000)
        }
    }

    /** [accuracy] in Metern, [kmh] = vom GPS gemessenes Tempo, null = keins. */
    data class Fix(val lat: Double, val lon: Double, val accuracy: Double, val time: Long, val kmh: Double? = null)

    private var lastMoving = start
    private var lastUpdate: Fix? = null
    private val recent = ArrayDeque<Fix>()

    /** Verarbeitet einen Standort. true = jetzt das Widget aktualisieren. */
    fun onFix(fix: Fix): Boolean {
        if (fix.accuracy > MAX_ACCURACY_M) return false
        recent.lastOrNull()?.let { if (fix.time <= it.time) return false }   // alter Standort, kam zu spät
        if (isMoving(fix)) lastMoving = fix.time
        recent.addLast(fix)
        while (recent.size > 1 && fix.time - recent.first().time > WINDOW_MS) recent.removeFirst()

        val last = lastUpdate
        // Halbe Messpause Spielraum: Sonst würde aus „alle 5 Minuten“ oft „alle 6 Minuten“.
        val due = last == null || fix.time - last.time >= timing.updateMs - timing.fixMs / 2 || meters(last, fix) >= UPDATE_M
        if (due) lastUpdate = fix
        return due
    }

    /** „Aktualisieren“ im Widget: Mit diesem Standort wurde eben aktualisiert, die 5 Minuten / 3 km zählen ab hier. */
    fun updatedAt(fix: Fix) { lastUpdate = fix }

    /**
     * Ist die letzte Aktualisierung überfällig, weil kein brauchbarer Standort kam? Dann lohnt sich einmal kurz GPS.
     * Ganz am Anfang schon nach einer Messpause, damit das Widget bald stimmt.
     */
    fun needsGps(now: Long) = lastUpdate.let { if (it == null) now - start >= timing.fixMs else now - it.time >= timing.updateMs }

    fun isOver(now: Long) = now - lastMoving >= timing.idleMs || now - start >= timing.maxMs

    /**
     * Schneller als Radfahren? Entweder sagt es das GPS, oder die Strecke seit einer früheren Messung ist selbst dann
     * lang genug, wenn beide Standorte ungenau waren. So zählt ein springender WLAN-Standort nicht als Fahrt.
     */
    private fun isMoving(fix: Fix): Boolean {
        if (fix.kmh != null && fix.accuracy <= GPS_ACCURACY_M && fix.kmh > MOVING_KMH) return true
        return recent.any { old ->
            val s = (fix.time - old.time) / 1000.0
            s >= MIN_SPAN_S && (meters(old, fix) - old.accuracy - fix.accuracy) / s * 3.6 > MOVING_KMH
        }
    }

    companion object {
        const val UPDATE_M = 3000.0
        const val MOVING_KMH = 25.0
        private const val MAX_ACCURACY_M = 1000.0
        private const val GPS_ACCURACY_M = 100.0
        private const val MIN_SPAN_S = 20.0
        private const val WINDOW_MS = 3 * 60_000L

        /** Entfernung in Metern, für kurze Strecken genau genug. */
        fun meters(a: Fix, b: Fix): Double {
            val ky = 111_320.0
            return hypot((b.lat - a.lat) * ky, (b.lon - a.lon) * ky * cos((a.lat + b.lat) / 2 * PI / 180))
        }
    }
}
