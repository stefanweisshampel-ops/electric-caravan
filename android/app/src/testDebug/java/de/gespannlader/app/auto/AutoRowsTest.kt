package de.gespannlader.app.auto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoRowsTest {
    private val labels = AutoRows.Labels("Durchfahrt", "Rangieren", "Andere Richtung", { "$it kW" }, { "ab $it €" }, "Preis ?")

    private fun row(title: String = "Hermsdorfer Kreuz", op: String = "EnBW", city: String = "Hermsdorf", kw: Int = 300, price: Double? = 0.59, rang: Boolean = false, ahead: Boolean? = true) =
        AutoRows.build(listOf(AutoSort.Hit(AutoStation("k", title, op, city, kw, price, 50.0, 10.0, rang), 12.3, ahead)), labels).single()

    @Test fun ratingIsReadableWithoutColour() {
        assertEquals("Durchfahrt · 300 kW · ab 0.59 €", row().details)
        assertEquals("Rangieren · 300 kW · ab 0.59 €", row(rang = true).details)
    }

    @Test fun otherDirectionComesFirst() = assertEquals("Andere Richtung · Durchfahrt · 300 kW · ab 0.59 €", row(ahead = false).details)

    @Test fun unknownDirectionSaysNothing() = assertEquals("Durchfahrt · 300 kW · ab 0.59 €", row(ahead = null).details)

    @Test fun missingPriceAndPower() = assertEquals("Durchfahrt · Preis ?", row(kw = 0, price = null).details)

    @Test fun nameWithoutRepetition() {
        assertEquals("EnBW · Hermsdorfer Kreuz", row().name)
        assertEquals("Fastned Ellerbrug · Roermond", row(title = "Fastned Ellerbrug", op = "Fastned", city = "Roermond").name)
        assertEquals("EnBW Gera", row(title = "EnBW Gera", city = "Gera").name)
        assertEquals("E.ON", row(title = "E.ON", op = "", city = "").name)
    }

    @Test fun nameWithoutLegalForm() {
        assertEquals("Fastned Deutschland · Rheinberg", row(title = "Fastned Deutschland GmbH & Co. KG", op = "", city = "Rheinberg").name)
        assertEquals("Tesla Germany · Pfungstadt", row(title = "Tesla Germany GmbH", op = "", city = "Pfungstadt").name)
        assertEquals("EnBW mobility+ · Braunschweig", row(title = "EnBW mobility+ AG und Co.KG", op = "", city = "Braunschweig").name)
        assertEquals("Agip Sesto", row(title = "Agip Sesto", op = "", city = "").name)
    }

    @Test fun longNamesAreCut() {
        val name = row(title = "x".repeat(200)).name
        assertEquals(45, name.length)
        assertTrue(name.endsWith("…"))
    }

    @Test fun oneRowPerStation() {
        val s = AutoStation("k", "a", "", "", 0, null, 50.0, 10.0, false)
        assertEquals(listOf(1.0, 2.0, 3.0), AutoRows.build(List(3) { AutoSort.Hit(s, it + 1.0, null) }, labels).map { it.km })
        assertEquals(emptyList<AutoRow>(), AutoRows.build(emptyList(), labels))
    }
}
