package de.gespannlader.app.auto

import android.content.Intent
import androidx.car.app.CarAppService
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.SessionInfo
import androidx.car.app.validation.HostValidator

/** Eingang für Android Auto. Nur in der App, wenn sie mit dem Schalter AUTO gebaut wurde (siehe android/AUTO.md). */
class AutoService : CarAppService() {

    /** Nur Googles eigene Auto-Apps dürfen sich verbinden (Liste mit Signaturen aus der Car App Library), auch in der Testversion. */
    override fun createHostValidator(): HostValidator =
        HostValidator.Builder(applicationContext)
            .addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample)
            .build()

    override fun onCreateSession(sessionInfo: SessionInfo): Session = object : Session() {
        override fun onCreateScreen(intent: Intent): Screen = NearbyScreen(carContext)
    }
}
