package de.gespannlader.app.auto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class AutoListTest {
    private val now = 1_800_000_000_000L
    private val day = 24 * 60 * 60_000L
    private val good = """{"k":"DE-50.9685_11.8550","t":"Park","o":"EnBW","c":"Gera","kw":300,"p":0.59,"d":1,"g":"ja"}"""

    private fun file(vararg stations: String, time: Long = now, v: Int = 1) = """{"v":$v,"t":$time,"list":[${stations.joinToString(",")}]}"""
    private fun parse(text: String?) = AutoList.parse(text, now)

    @Test fun readsAStation() {
        val list = parse(file(good, time = now - day))!!
        assertEquals(now - day, list.time)
        assertEquals(listOf(AutoStation("DE-50.9685_11.8550", "Park", "EnBW", "Gera", 300, 0.59, 50.9685, 11.8550, false)), list.stations)
    }

    @Test fun turquoiseAndMissingPrice() {
        val s = parse(file(good.replace("\"ja\"", "\"rangieren\"").replace("0.59", "null")))!!.stations.single()
        assertEquals(true, s.rang)
        assertNull(s.price)
    }

    @Test fun brokenFilesGiveNoData() {
        val whole = file(good)
        listOf(null, "", "kaputt", "[]", "{}", "null", whole.dropLast(20), """{"v":1,"t":$now}""", """{"v":1,"t":$now,"list":{}}""", file()).forEach { assertNull(it, parse(it)) }
    }

    @Test fun otherVersionGivesNoData() = assertNull(parse(file(good, v = 2)))

    @Test fun sevenDaysAreTheLimit() {
        assertNotNull(parse(file(good, time = now - 7 * day)))
        assertNull(parse(file(good, time = now - 7 * day - 1)))
    }

    @Test fun wrongClock() {
        assertNotNull(parse(file(good, time = now + 60_000)))
        assertNull(parse(file(good, time = now + day)))
    }

    @Test fun neverAustria() {
        val at = good.replace("DE-50.9685_11.8550", "AT-48.2000_16.3700")
        assertEquals(listOf("DE-50.9685_11.8550"), parse(file(at, good))!!.stations.map { it.key })
        assertNull(parse(file(at)))
    }

    @Test fun badEntriesAreSkipped() {
        val bad = listOf("null", "5", "{}", good.replace("50.9685", "95.0"), good.replace("50.9685", "5.0.1"), good.replace("DE-", ""),
            good.replace("\"ja\"", "\"eng\""), good.replace("\"ja\"", "\"ungeeignet\""), good.replace(",\"g\":\"ja\"", ""))
        assertEquals(1, parse(file(*bad.toTypedArray(), good))!!.stations.size)
    }
}
