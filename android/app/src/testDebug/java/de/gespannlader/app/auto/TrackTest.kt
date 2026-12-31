package de.gespannlader.app.auto

import de.gespannlader.app.DriveRules.Fix
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

class TrackTest {
    private val track = Track()
    private var north = 0.0
    private var east = 0.0
    private var time = 0L

    private fun fix(n: Double = north, e: Double = east, accuracy: Double = 10.0) =
        Fix(50.0 + n / 111_320, 10.0 + e / (111_320 * cos(50 * PI / 180)), accuracy, time)

    /** Fährt [seconds] Sekunden in Richtung [deg], eine Messung alle [step] Sekunden. */
    private fun drive(deg: Double, kmh: Double, seconds: Int, step: Int = 5, accuracy: Double = 10.0) = repeat(seconds / step) {
        time += step * 1000L
        north += kmh / 3.6 * step * cos(deg * PI / 180)
        east += kmh / 3.6 * step * sin(deg * PI / 180)
        track.onFix(fix(accuracy = accuracy))
    }

    private fun heading() = track.heading(time)
    private fun assertHeading(deg: Double) { assertNotNull(heading()); assertEquals(0.0, Track.angle(deg, heading()!!), 3.0) }

    @Test fun unknownAtTheStart() {
        assertNull(track.position)
        drive(0.0, 0.0, 60)
        assertNotNull(track.position)
        assertNull(heading())
    }

    @Test fun followsTheRoad() {
        drive(0.0, 80.0, 60); assertHeading(0.0)
        drive(90.0, 80.0, 60); assertHeading(90.0)
        drive(271.0, 80.0, 60); assertHeading(271.0)
    }

    @Test fun oneFixPerMinuteIsEnough() { drive(45.0, 90.0, 300, step = 60); assertHeading(45.0) }

    @Test fun uTurn() {
        drive(0.0, 80.0, 120)
        drive(180.0, 80.0, 30)
        assertHeading(180.0)
    }

    @Test fun acrossNorth() {
        drive(359.0, 100.0, 60); assertHeading(359.0)
        drive(1.0, 100.0, 60); assertHeading(1.0)
        assertEquals(2.0, Track.angle(359.0, 1.0), 1e-9)
        assertEquals(180.0, Track.angle(0.0, 180.0), 1e-9)
    }

    @Test fun standingKeepsTheDirectionForTenMinutes() {
        drive(90.0, 80.0, 120)
        drive(0.0, 0.0, 9 * 60); assertHeading(90.0)
        drive(0.0, 0.0, 2 * 60); assertNull(heading())
    }

    @Test fun withoutNewFixesTheDirectionExpires() {
        drive(90.0, 80.0, 120)
        assertNotNull(track.heading(time + 10 * 60_000))
        assertNull(track.heading(time + 10 * 60_000 + 1))
    }

    @Test fun reversingKeepsTheDirection() {
        drive(0.0, 60.0, 60)
        drive(180.0, 6.0, 60)
        assertHeading(0.0)
    }

    @Test fun manoeuvringAfterALongBreakGivesNoDirection() {
        drive(0.0, 0.0, 60)
        repeat(10) { drive(0.0, 6.0, 20); drive(180.0, 6.0, 20) }
        assertNull(heading())
    }

    @Test fun slowTrafficJamKeepsTheDirection() {
        drive(0.0, 90.0, 120)
        drive(0.0, 5.0, 40 * 60)
        assertHeading(0.0)
    }

    @Test fun singleJumpIsIgnored() {
        drive(0.0, 80.0, 60)
        val before = track.position
        time += 1000
        track.onFix(fix(n = north + 50_000))
        assertEquals(before, track.position)
        drive(0.0, 80.0, 10)
        assertHeading(0.0)
        assertEquals(fix(), track.position)
    }

    @Test fun confirmedJumpStartsAnew() {
        drive(0.0, 80.0, 60)
        east += 80_000
        drive(90.0, 60.0, 10)
        assertEquals(fix(), track.position)
        assertNull(heading())
        drive(90.0, 60.0, 30)
        assertHeading(90.0)
    }

    @Test fun inaccurateFixNeedsConfirmation() {
        time = 1000; track.onFix(fix(accuracy = 2000.0))
        assertNull(track.position)
        time = 60_000; track.onFix(fix(accuracy = 2000.0))
        assertNotNull(track.position)
    }

    @Test fun inaccurateFixesDoNotInventADirection() {
        repeat(20) { time += 30_000; track.onFix(fix(n = if (it % 2 == 0) 0.0 else 900.0, accuracy = 500.0)) }
        assertNull(heading())
    }

    @Test fun lateFixIsIgnored() {
        drive(0.0, 80.0, 60)
        val now = track.position!!
        track.onFix(now.copy(lat = 51.0, time = now.time - 1000))
        track.onFix(now.copy(lat = 51.0))
        assertEquals(now, track.position)
    }

    @Test fun tunnelIsNotAJump() {
        drive(0.0, 80.0, 60)
        time += 5 * 60_000; north += 7000
        track.onFix(fix())
        assertEquals(fix(), track.position)
        assertHeading(0.0)
    }
}
