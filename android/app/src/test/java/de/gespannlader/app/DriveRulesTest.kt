package de.gespannlader.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DriveRulesTest {
    private val min = 60_000L
    private val rules = DriveRules(0)
    private var meters = 0.0

    /** Fährt [minutes] Minuten nach Norden, eine Messung pro Minute. Gibt die Minuten der Aktualisierungen zurück. */
    private fun drive(from: Int, minutes: Int, kmh: Double, accuracy: Double = 20.0, gpsSpeed: Boolean = false): List<Int> =
        (from until from + minutes).filter { m ->
            meters += kmh * 1000 / 60
            rules.onFix(DriveRules.Fix(48.0 + meters / 111_320, 11.0, accuracy, m * min, if (gpsSpeed) kmh else null))
        }

    @Test fun jamUpdatesEveryFiveMinutes() = assertEquals(listOf(1, 6, 11, 16), drive(1, 18, 5.0))

    @Test fun standingStillStillUpdates() = assertEquals(listOf(1, 6, 11), drive(1, 12, 0.0))

    @Test fun fastDrivingUpdatesAfterThreeKilometres() = assertEquals(listOf(1, 3, 5, 7), drive(1, 8, 100.0))

    @Test fun manualRefreshRestartsTheFiveMinutes() {
        drive(1, 3, 5.0)   // aktualisiert in Minute 1
        rules.updatedAt(DriveRules.Fix(48.0 + meters / 111_320, 11.0, 20.0, 3 * min))
        assertEquals(listOf(8, 13), drive(4, 10, 5.0))
    }

    @Test fun cityTrafficKeepsDriveAlive() {
        drive(1, 60, 30.0)
        assertFalse(rules.isOver(60 * min))
    }

    @Test fun cyclingSpeedEndsAfterTwentyMinutes() {
        drive(1, 19, 18.0, gpsSpeed = true)
        assertFalse(rules.isOver(19 * min))
        assertTrue(rules.isOver(20 * min))
    }

    @Test fun endsAboutTwentyMinutesAfterArrival() {
        drive(1, 30, 80.0)
        drive(31, 25, 0.0)
        assertFalse(rules.isOver(49 * min))
        assertTrue(rules.isOver(53 * min))
    }

    @Test fun jumpingInaccurateFixesAreNotDriving() {
        for (m in 1..19) rules.onFix(DriveRules.Fix(48.0 + (m % 2) * 0.008, 11.0, 500.0, m * min))
        assertTrue(rules.isOver(20 * min))
    }

    @Test fun endsAfterSixHoursAtTheLatest() {
        drive(1, 360, 100.0)
        assertFalse(rules.isOver(359 * min))
        assertTrue(rules.isOver(360 * min))
    }

    @Test fun uselessFixesAskForGps() {
        assertFalse(rules.onFix(DriveRules.Fix(48.0, 11.0, 2500.0, min)))
        assertTrue(rules.needsGps(min))   // am Anfang gleich
        assertTrue(rules.onFix(DriveRules.Fix(48.0, 11.0, 20.0, 2 * min)))
        assertFalse(rules.needsGps(6 * min))
        assertTrue(rules.needsGps(7 * min))
    }

    @Test fun longGapCountsAsDrivingWhenFarEnough() {
        drive(1, 1, 50.0)
        meters += 15_000
        assertEquals(listOf(19), drive(19, 1, 50.0))
        assertFalse(rules.isOver(38 * min))
    }
}
