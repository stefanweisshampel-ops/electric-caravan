package de.gespannlader.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class NavLinksTest {
    private fun target(link: String) = NavLinks.parse(link)!!

    @Test fun allFormatsHaveOnePositionWithFiveDecimals() {
        val t = target("geo:49.3657,11.2074?q=49.3657,11.2074(Ladepark%20N%C3%BCrnberg)")
        assertEquals("Ladepark Nürnberg", t.name)
        assertEquals("geo:49.36570,11.20740?q=49.36570,11.20740(Ladepark%20N%C3%BCrnberg)", t.geo)
        assertEquals("https://www.google.com/maps/search/?api=1&query=49.36570,11.20740", t.search)
        assertEquals("49.36570, 11.20740", t.coordinates)
        assertEquals("geo:49.36570,11.20740", t.geoPlain)
        assertEquals("geo:0,0?q=49.36570,11.20740(Ladepark%20N%C3%BCrnberg)", t.geoZero)
        assertEquals("https://www.google.com/maps/dir/?api=1&destination=49.36570,11.20740", t.directions)
    }

    @Test fun decimalPointInGermanLocale() {
        val old = Locale.getDefault()
        try {
            Locale.setDefault(Locale.GERMANY)
            assertEquals("geo:49.36570,11.20740", target("geo:49.3657,11.2074").geoPlain)
        } finally { Locale.setDefault(old) }
    }

    @Test fun negativeLongitude() =
        assertEquals("geo:51.50000,-0.12780", target("geo:51.5,-0.1278?q=51.5,-0.1278(London)").geoPlain)

    @Test fun specialCharactersInName() {
        val t = target("geo:1.0,2.0?q=1.0,2.0(A%26B%20%2B%20C%20(Nord))")
        assertEquals("A&B + C Nord", t.name)
        assertEquals("geo:1.00000,2.00000?q=1.00000,2.00000(A%26B%20%2B%20C%20Nord)", t.geo)
        assertEquals("100%", target("geo:1,2?q=1,2(100%)").name)
    }

    @Test fun withoutName() = assertEquals("geo:1.00000,2.00000?q=1.00000,2.00000", target("geo:1,2?q=1,2()").geo)

    @Test fun otherLinksAreIgnored() {
        assertNull(NavLinks.parse("https://www.google.com/maps/@?api=1&center=49.3,11.2"))
        assertNull(NavLinks.parse("geo:91,11"))
        assertNull(NavLinks.parse("geo:0"))
    }

    private val dir = "https://www.google.com/maps/dir/?api=1&travelmode=driving&"

    @Test fun wholeRouteKeepsAllPointsInOrder() {
        val r = NavLinks.parseRoute(dir + "origin=51.50000%2C11.99000&destination=56.09000%2C8.24000&waypoints=52.85000%2C9.69000%7C54.18000%2C9.94000")!!
        assertEquals("geo:52.85000,9.69000?q=52.85000,9.69000", r.next.geo)
        val points = Regex("""lat="([^"]+)" lon="([^"]+)"><name>([^<]+)<""").findAll(r.gpx("Start", "Stopp", "Ziel"))
            .map { it.groupValues.drop(1).joinToString(" ") }.toList()
        assertEquals(listOf("51.50000 11.99000 Start", "52.85000 9.69000 Stopp 1", "54.18000 9.94000 Stopp 2", "56.09000 8.24000 Ziel"), points)
        assertEquals(true, r.hasStops)
        assertEquals(3, r.last)
        assertEquals("54.18000, 9.94000", r.target(2).coordinates)
        assertEquals("56.09000, 8.24000", r.target(r.last).coordinates)
    }

    @Test fun routeWithoutStopsGoesStraightToTheDestination() {
        val r = NavLinks.parseRoute(dir + "origin=51.5%2C11.99&destination=52.5,13.4")!!
        assertEquals(false, r.hasStops)
        assertEquals("52.50000, 13.40000", r.next.coordinates)
    }

    @Test fun otherLinksAreNoRoute() {
        assertNull(NavLinks.parseRoute("https://www.google.com/maps/dir/?api=1&destination=49.3,11.2"))
        assertNull(NavLinks.parseRoute(dir + "origin=Berlin&destination=Hamburg"))
        assertNull(NavLinks.parseRoute(dir + "origin=51.5,11.9&destination=99,11"))
        assertNull(NavLinks.parseRoute("https://example.com/maps/dir/?api=1&origin=1,1&destination=2,2"))
    }
}
