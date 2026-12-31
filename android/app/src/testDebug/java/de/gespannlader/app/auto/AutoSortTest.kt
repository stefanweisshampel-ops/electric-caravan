package de.gespannlader.app.auto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoSortTest {
    private fun s(key: String, lat: Double, lon: Double, rang: Boolean = false) = AutoStation(key, key, "", "", 300, null, lat, lon, rang)
    private val north = s("nord", 50.5, 10.0)      // 56 km
    private val south = s("sued", 49.9, 10.0)      // 11 km
    private val east = s("ost", 50.0, 10.3)        // 21 km
    private val all = listOf(north, south, east)

    private fun keys(heading: Double?, max: Int = 9, list: List<AutoStation> = all) =
        AutoSort.nearest(list, 50.0, 10.0, heading, max).map { it.station.key + when (it.ahead) { true -> "+"; false -> "-"; null -> "?" } }

    @Test fun withoutDirectionOnlyDistance() = assertEquals(listOf("sued?", "ost?", "nord?"), keys(null))

    @Test fun aheadComesFirst() = assertEquals(listOf("nord+", "sued-", "ost-"), keys(0.0))

    @Test fun sidewaysCountsUpTo75Degrees() {
        assertEquals(listOf("ost+", "nord+", "sued-"), keys(16.0))
        assertEquals(listOf("nord+", "sued-", "ost-"), keys(14.0))
    }

    @Test fun directionAcrossNorth() = assertEquals(keys(1.0), keys(359.0))

    @Test fun stationAtTheCarIsAlwaysAhead() =
        assertEquals("hier+", keys(0.0, list = all + s("hier", 49.998, 10.0)).first())

    @Test fun turquoiseCountsLikeGreen() =
        assertEquals(listOf("tuerkis+", "gruen+"), keys(0.0, list = listOf(s("gruen", 50.2, 10.0), s("tuerkis", 50.1, 10.0, rang = true))))

    @Test fun closestIsAlwaysInTheList() {
        val far = List(6) { s("weit$it", 51.0 + it * 0.1, 10.0) }   // alle voraus, ab 111 km
        val near = s("nah", 49.97, 10.0)                            // 3 km hinter dem Auto
        assertEquals(listOf("weit0+", "weit1+", "weit2+", "weit3+", "weit4+", "nah-"), keys(0.0, max = 6, list = far + near))
        assertEquals(listOf("nah+", "weit0-", "weit1-"), keys(180.0, max = 3, list = far + near))
        assertEquals(listOf("weit0+"), keys(0.0, max = 1, list = far + near))
    }

    @Test fun respectsTheMaximum() {
        assertEquals(1, keys(0.0, max = 1).size)
        assertEquals(emptyList<String>(), keys(0.0, list = emptyList()))
    }

    @Test fun distanceIsRight() = assertEquals(504.0, AutoSort.km(52.5200, 13.4050, 48.1351, 11.5820), 2.0)   // Berlin–München

    @Test fun twentyThousandStationsAreFast() {
        val many = List(20_000) { s("x$it", 40 + it % 200 * 0.1, it / 200 * 0.2) }
        val t = System.nanoTime()
        val hits = AutoSort.nearest(many, 50.0, 10.0, 90.0, 6)
        assertTrue("${(System.nanoTime() - t) / 1_000_000} ms", System.nanoTime() - t < 2_000_000_000)
        assertEquals(6, hits.size)
        assertTrue(hits.all { it.ahead == true } && hits.zipWithNext().all { (a, b) -> a.km <= b.km })
    }
}
