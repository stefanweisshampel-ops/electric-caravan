package de.gespannlader.app.auto

/** Eine Zeile der Liste. [number] steht links und auf dem Kartenpunkt. */
data class AutoRow(val number: String, val km: Double, val name: String, val details: String, val station: AutoStation)

/** Texte der Liste, ohne Android-Teile (getestet in AutoRowsTest). */
object AutoRows {
    class Labels(
        val green: String, val turquoise: String, val aside: String,
        val kw: (Int) -> String, val price: (Double) -> String, val noPrice: String,
    )

    private const val MAX_NAME = 60
    private val LEGAL = Regex("""\s+(GmbH|AG|SE|KG|B\.?V\.?|S\.?A\.?S?\.?|A/S|ApS)(\s*&\s*Co\.?\s*KG)?\s*$""")

    fun build(hits: List<AutoSort.Hit>, l: Labels): List<AutoRow> = hits.mapIndexed { i, h ->
        AutoRow((i + 1).toString(), h.km, name(h.station), details(h, l), h.station)
    }

    /** Betreiber, Name und Ort, ohne Wiederholungen: „EnBW · Gera“, „Fastned · Ladepark Hermsdorfer Kreuz“. */
    private fun name(s: AutoStation): String {
        val parts = mutableListOf<String>()
        if (!s.title.contains(s.op, ignoreCase = true)) parts += s.op
        parts += s.title.replace(LEGAL, "")   // „Tesla Germany GmbH“ braucht im Auto zu viel Platz
        if (!s.title.contains(s.city, ignoreCase = true)) parts += s.city
        val name = parts.filter { it.isNotBlank() }.joinToString(" · ") { it.trim() }
        return if (name.length <= MAX_NAME) name else name.take(MAX_NAME - 1).trimEnd() + "…"
    }

    /** Das Wichtigste zuerst, falls der Platz nicht reicht: Richtung, Bewertung, Leistung, Preis. */
    private fun details(h: AutoSort.Hit, l: Labels) = listOfNotNull(
        l.aside.takeIf { h.ahead == false },
        if (h.station.rang) l.turquoise else l.green,
        h.station.kw.takeIf { it > 0 }?.let(l.kw),
        h.station.price?.let(l.price) ?: l.noPrice,
    ).joinToString(" · ")
}
