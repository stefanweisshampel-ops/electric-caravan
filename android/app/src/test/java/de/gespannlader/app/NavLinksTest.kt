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
}
