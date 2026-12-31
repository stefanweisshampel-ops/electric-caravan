package de.gespannlader.app.auto

import android.content.Context
import de.gespannlader.app.DriveRules
import java.io.File
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Nur Debug-Version: gerechnete Fahrt für Tests am PC-Autodisplay. Die Datei kann nur adb anlegen (vor dem Öffnen der Ansicht):
 * adb shell "run-as de.gespannlader.app.debug sh -c 'echo 50.9 11.9 270 100 60 > no_backup/auto-test.txt'"
 * = Breite, Länge, Richtung in Grad, km/h, Sekunden zwischen den Aktualisierungen. Datei löschen = echte Ortung.
 */
class AutoTest private constructor(private val lat: Double, private val lon: Double, private val deg: Double, private val kmh: Double, val updateMs: Long) {
    private var start = 0L

    fun fix(now: Long): DriveRules.Fix {
        if (start == 0L) start = now
        val m = kmh / 3.6 * (now - start) / 1000
        return DriveRules.Fix(lat + m * cos(deg * PI / 180) / 111_320, lon + m * sin(deg * PI / 180) / (111_320 * cos(lat * PI / 180)), 5.0, now)
    }

    companion object {
        fun read(context: Context): AutoTest? = try {
            val n = File(context.noBackupFilesDir, "auto-test.txt").readText().trim().split(" ").map { it.toDouble() }
            AutoTest(n[0], n[1], n[2], n[3], (n[4] * 1000).toLong())
        } catch (e: Exception) { null }
    }
}
