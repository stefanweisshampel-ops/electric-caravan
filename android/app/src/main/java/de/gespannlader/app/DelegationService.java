package de.gespannlader.app;

import com.google.androidbrowserhelper.locationdelegation.LocationDelegationExtraCommandHandler;

/**
 * Wie der Standard-DelegationService der androidbrowserhelper-Bibliothek, zusätzlich mit
 * Standort-Weitergabe: Fragt die Seite nach dem Standort, holt Chrome die Freigabe über die App
 * (Android-Berechtigung der App) statt über seine eigene Browser-Berechtigung.
 */
public class DelegationService extends com.google.androidbrowserhelper.trusted.DelegationService {
    @Override
    public void onCreate() {
        super.onCreate();
        registerExtraCommandHandler(new LocationDelegationExtraCommandHandler());
    }
}
