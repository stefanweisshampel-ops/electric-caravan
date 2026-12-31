package de.gespannlader.app.auto

import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.Template
import de.gespannlader.app.R
import de.gespannlader.app.WidgetStore

/** Platzhalter aus Schritt 0: nur Titel und Hinweis, keine Stationsdaten. */
class StartScreen(carContext: CarContext) : Screen(carContext) {

    // setTitle/setHeaderAction gelten als veraltet, der Nachfolger setHeader braucht aber Car API 7. Diese hier gehen überall.
    @Suppress("DEPRECATION")
    override fun onGetTemplate(): Template {
        val text = WidgetStore.localized(carContext)   // Sprache wie in der App und im Widget
        return MessageTemplate.Builder(text.getString(R.string.auto_empty))
            .setTitle(text.getString(R.string.auto_title))
            .setHeaderAction(Action.APP_ICON)
            .build()
    }
}
