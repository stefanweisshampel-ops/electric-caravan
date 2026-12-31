package de.gespannlader.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.ComponentName
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withResumed
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Die ganze App: eine WebView, die immer die Live-Website https://gespann-lader.de lädt.
 * Nie eine lokale Kopie laden – die E-Control-API (Österreich) prüft den Referer gespann-lader.de.
 *
 * Nativ dazu kommen nur: Standortabfrage (nur bei Nutzung), Teilen über das Android-Menü,
 * App-Links / „Mit Gespann-Lader öffnen“, Kurzbefehle und die Zurück-Taste.
 */
class MainActivity : ComponentActivity() {

    private lateinit var web: WebView
    private lateinit var offline: View
    private lateinit var backCallback: OnBackPressedCallback
    private var mainFrameFailed = false
    private var webDestroyed = false

    /** Wartende Standortanfrage der Website, bis der Nutzer im Android-Dialog geantwortet hat. */
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val askLocation =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val (origin, callback) = pendingGeo ?: return@registerForActivityResult
            pendingGeo = null
            // „Genau“ oder „Ungefähr“ reicht beides.
            callback.invoke(origin, result.values.any { it }, false)
        }

    /** Route Stopp für Stopp: auch ohne Erlaubnis geht es zum ersten Halt, dann eben ohne Benachrichtigung. */
    private val askNotifyForRoute =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { RouteSteps.go(this) }

    // ---------- Widget „Durchfahrt in der Nähe“: Zustand ----------
    /** true, solange der „Aktualisieren“-Knopf des Widgets abgearbeitet wird (danach zurück zum Startbildschirm). */
    private var widgetRefresh = false
    /** true, wenn dieses „Aktualisieren“ von „Fahrt starten“ kommt: danach den Fahrt-Modus einschalten. */
    private var driveStart = false
    /** Standort, für den die Website noch nach den nächsten Ladern gefragt werden muss. */
    private var widgetLocation: Location? = null
    /** Standort, nach dem die Website gerade gefragt wurde (Antwort kommt über GLNative). */
    private var widgetAsked: Location? = null
    /** true, wenn alle Lader für den Fahrt-Modus gefragt sind, nicht nur die 5 nächsten. */
    private var askedAll = false
    private var pageReady = false
    /** true, wenn für dieses „Aktualisieren“ die Kartenseite schon neu geladen wurde (nur ein Versuch). */
    private var widgetPageLoaded = false
    /** Android Auto: Diese geladene Seite wurde schon nach der Liste gefragt / die Antwort steht noch aus. */
    private var autoAsked = false
    private var autoWaiting = false
    private var autoPageTime = 0L
    private val handler = Handler(Looper.getMainLooper())
    /** Schon zum Startbildschirm zurückgeschickt (siehe goHome)? */
    private var sentHome = false
    private val widgetTimeout = Runnable { if (widgetRefresh) finishWidgetRefresh(false) }

    private val askLocationForWidget =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            // Nicht „result“ auswerten: Darin kann auch die Frage nach Benachrichtigungen stecken (siehe beginDrive).
            if (driveStart) beginDrive()
            else if (hasLocationPermission()) locateForWidget(fresh = true)
            else { Toast.makeText(this, widgetText(R.string.widget_no_location), Toast.LENGTH_LONG).show(); widgetRefresh = false }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        web = findViewById(R.id.web)
        offline = findViewById(R.id.offline)
        findViewById<View>(R.id.reload).setOnClickListener { offline.visibility = View.GONE; web.reload() }

        // Ab Android 15 zeichnet die App unter Status- und Navigationsleiste: Platz dafür freihalten,
        // auch für die Tastatur.
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.root)) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }

        backCallback = object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack()
                isEnabled = web.canGoBack()
            }
        }
        onBackPressedDispatcher.addCallback(this, backCallback)

        setupWebView()
        publishShortcuts()

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(urlFromIntent(intent) ?: START_URL)
        }
        if (savedInstanceState == null) startWidgetRefreshIfAsked(intent)
        else refreshAfterRecreate?.let { startWidgetRefresh(it == NearbyWidget.ACTION_DRIVE) }
        refreshAfterRecreate = null
        pinWidgetIfAsked(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        urlFromIntent(intent)?.let { open(it) }
        startWidgetRefreshIfAsked(intent)
        pinWidgetIfAsked(intent)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        // Nur in der Debug-Version: Seite mit chrome://inspect am PC untersuchen können.
        if (isDebug()) WebView.setWebContentsDebuggingEnabled(true)
        // Nur in der Debug-Version: app.js auch dann ersetzen, wenn der Service Worker der Website die Anfrage stellt.
        if (isDebug() && WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)
        ) {
            ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
                override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? = testAppJs(request.url)
            })
        }

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true          // Filter, Sprache und Anmeldung der Website (localStorage)
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // Kennung für die Website, z. B. für passende Hinweistexte in der App
            userAgentString = "$userAgentString GespannLaderApp/${versionName()}" +
                (if (BuildConfig.PRO) " GespannLaderPro/1" else "")   // schaltet auf der Website die Routenplanung frei
        }

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.isForMainFrame && handleNavigation(request.url)

            @Deprecated("Nur für Android 6 (API 23)")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                handleNavigation(url.toUri())

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                testAppJs(request.url)

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                mainFrameFailed = false
                pageReady = false
                // Seite lädt neu, bevor sie geantwortet hat: Die Antwort kommt nicht mehr, also danach noch einmal fragen.
                widgetAsked?.let { if (widgetLocation == null) widgetLocation = it }
                widgetAsked = null
                if (BuildConfig.AUTO) { autoAsked = false; autoWaiting = false; autoPageTime = System.currentTimeMillis() }
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) mainFrameFailed = true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                offline.visibility = if (mainFrameFailed) View.VISIBLE else View.GONE
                pageReady = !mainFrameFailed && url != null && isOwn(url.toUri())
                if (pageReady) { syncWidgetLanguage(); askWebForWidget(); if (BuildConfig.AUTO) askWebForAuto() }
                else if (mainFrameFailed) finishWidgetRefresh(false)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                backCallback.isEnabled = view.canGoBack()
            }

            // Stürzt der Browser-Teil der WebView ab, die Seite neu aufbauen statt die App zu beenden.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                webDestroyed = true
                // Läuft gerade „Aktualisieren“, macht die neu aufgebaute Activity damit weiter.
                if (widgetRefresh) {
                    refreshAfterRecreate = if (driveStart) NearbyWidget.ACTION_DRIVE else NearbyWidget.ACTION_REFRESH
                    widgetRefresh = false
                    handler.removeCallbacks(widgetTimeout)
                }
                recreate()
                return true
            }
        }

        // Testmenü für Navi-Formate: langer Druck auf „Navigieren“ (nur mit dem Bauschalter TEST_MENU, siehe app/build.gradle)
        if (BuildConfig.TEST_MENU) web.setOnLongClickListener {
            val target = web.hitTestResult.extra?.let { NavLinks.parse(it) }
            if (target != null) NavPicker.showTestMenu(this, target)
            target != null
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                if (!isOwn(origin.toUri())) { callback.invoke(origin, false, false); return }
                if (hasLocationPermission()) { callback.invoke(origin, true, false); return }
                pendingGeo?.let { (o, c) -> c.invoke(o, false, false) }
                pendingGeo = origin to callback
                askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }

            override fun onGeolocationPermissionsHidePrompt() {
                pendingGeo = null
            }
        }

        // WebView kennt navigator.share nicht. Darum stellt die App es der Website bereit
        // (nur für https://gespann-lader.de) und öffnet damit das Android-Teilen-Menü.
        // Ohne diese Funktionen (sehr alte WebView) zeigt die Website einfach „Per WhatsApp teilen / Link kopieren“.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addWebMessageListener(web, "GLNative", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
                    if (!isMainFrame) return@addWebMessageListener
                    val data = message.data
                    val type = try { JSONObject(data ?: "").optString("type") } catch (e: Exception) { "" }
                    if (BuildConfig.AUTO && type == "auto") { onAutoAnswer(data); return@addWebMessageListener }
                    when (type) {
                        "clip" -> reply.postMessage(JSONObject().put("type", "clip").put("text", codeFromClipboard()).toString())
                        "nearby" -> onWidgetAnswer(data)
                        else -> shareFromWeb(data)
                    }
                }
                WebViewCompat.addDocumentStartJavaScript(web, BRIDGE_SCRIPT, setOf(ORIGIN))
            }
        }
    }

    // ---------- Links ----------

    /** true = die App kümmert sich selbst darum; false = die WebView lädt die Adresse normal. */
    private fun handleNavigation(uri: Uri): Boolean {
        if (uri.scheme == "about") return false
        if (isOwn(uri)) {
            if (uri.scheme == "http") { web.loadUrl(uri.buildUpon().scheme("https").build().toString()); return true }
            return false
        }
        openExternal(uri)
        return true
    }

    /** Fremde Links (andere Websites, Google Maps, WhatsApp, Mail, Telefon …) außerhalb der App öffnen. */
    private fun openExternal(uri: Uri) {
        val intent: Intent? = when (uri.scheme?.lowercase()) {
            "http", "https" -> Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
            "intent" -> try {
                Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                }
            } catch (e: Exception) { null }
            else -> Intent(Intent.ACTION_VIEW, uri)
        }
        // „Ganze Route navigieren“ der Routenplanung: Navi-App wählen lassen statt gleich Google Maps zu öffnen
        NavLinks.parseRoute(uri.toString())?.let { route ->
            NavPicker.showRoute(this, route) { app, send ->
                RouteSteps.prepare(this, route.link, app, send)
                if (RouteSteps.needsPermission(this)) askNotifyForRoute.launch(Manifest.permission.POST_NOTIFICATIONS)
                else RouteSteps.go(this)
            }
            return
        }
        try {
            // geo: („Navigieren“ in der Stationsansicht): immer die Auswahl zeigen, auch wenn Google Maps Standard ist
            if (intent != null && uri.scheme.equals("geo", ignoreCase = true)) {
                val target = NavLinks.parse(uri.toString())
                if (target != null) NavPicker.show(this, target)
                else startActivity(Intent.createChooser(intent, getString(R.string.nav_chooser)))
                return
            }
            if (intent != null) { startActivity(intent); return }
        } catch (e: ActivityNotFoundException) { /* unten: Ersatzadresse oder Hinweis */ }
        val fallback = intent?.getStringExtra("browser_fallback_url")?.toUri()
        if (fallback != null && (fallback.scheme == "https" || fallback.scheme == "http")) {
            try { startActivity(Intent(Intent.ACTION_VIEW, fallback).addCategory(Intent.CATEGORY_BROWSABLE)); return } catch (e: ActivityNotFoundException) { }
        }
        Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_SHORT).show()
    }

    /** Adresse aus einem App-Link, Kurzbefehl oder „Mit Gespann-Lader öffnen“ – null = nichts Neues laden. */
    private fun urlFromIntent(intent: Intent?): String? {
        when (intent?.action) {
            Intent.ACTION_VIEW -> return intent.data?.takeIf { isOwn(it) }?.let { appUrl(it) }
            Intent.ACTION_SEND -> {
                val text = sharedText(intent)
                val link = LINK.find(text)?.value?.trimEnd('.', ',', ';', ':', '!', '?', ')', ']')
                if (link != null) return appUrl(link.toUri())
                openSharedPlace(text)   // z. B. aus Google Maps geteilt
                return null
            }
        }
        return null
    }

    /** Immer https://gespann-lader.de, und ?app=1 anhängen, damit die Website weiß, dass sie in der App läuft. */
    private fun appUrl(uri: Uri): String {
        val b = uri.buildUpon().scheme("https").encodedAuthority(HOST)
        if (uri.getQueryParameter("app") == null) b.appendQueryParameter("app", "1")
        return b.build().toString()
    }

    /** Lädt eine Adresse. Ist dieselbe Seite schon offen, wird nur der Teil nach # gewechselt (kein Neuladen). */
    private fun open(url: String) {
        offline.visibility = View.GONE
        val current = web.url
        val sameDoc = current != null && current.substringBefore('#') == url.substringBefore('#') && !mainFrameFailed
        val fragment = url.toUri().encodedFragment
        when {
            sameDoc && fragment == null -> Unit   // z. B. Kurzbefehl „Karte“: Seite einfach so lassen
            // Seite lädt noch, z. B. nachdem Android die App im Hintergrund beendet hat: Der neue Teil nach # ginge verloren.
            sameDoc && pageReady -> web.evaluateJavascript(
                "history.replaceState(null,'',location.pathname+location.search);location.hash=${JSONObject.quote(fragment)};", null,
            )
            else -> web.loadUrl(url)
        }
    }

    private fun isOwn(uri: Uri): Boolean =
        (uri.scheme == "https" || uri.scheme == "http") &&
            (uri.host.equals(HOST, ignoreCase = true) || uri.host.equals("www.$HOST", ignoreCase = true))

    // ---------- Teilen ----------

    private fun shareFromWeb(json: String?) {
        val o = try { JSONObject(json ?: return) } catch (e: Exception) { return }
        // Nur was die Website schickt (Name und Stations-Link). Keine Koordinaten oder fremden Links anhängen: Zum Navigieren
        // gibt es „Navigieren“, und mehrere Ortsangaben in einem Text verwirren Navi-Apps.
        val body = listOf(o.optString("text"), o.optString("url")).filter { it.isNotBlank() }.joinToString("\n")
        if (body.isBlank()) return
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, body)
        o.optString("title").takeIf { it.isNotBlank() }?.let { send.putExtra(Intent.EXTRA_SUBJECT, it) }
        val chooser = Intent.createChooser(send, getString(R.string.share_chooser))
        // Die App selbst und alles, was ein Navi sein kann, nicht als Ziel anbieten (dafür gibt es „Navigieren“)
        val hidden = NavPicker.navTargets(packageManager, send) + ComponentName(this, MainActivity::class.java)
        chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, hidden.toTypedArray())
        startActivity(chooser)
    }

    // ---------- Anmeldecode aus der Zwischenablage ----------

    /**
     * Für den „Einfügen“-Knopf bei der Anmeldung: Gibt nur einen Anmeldecode (6–10 Ziffern) aus der
     * Zwischenablage weiter, nie anderen Text. Wird nur auf Knopfdruck gelesen.
     */
    private fun codeFromClipboard(): String {
        val clip = try { getSystemService(ClipboardManager::class.java)?.primaryClip } catch (e: Exception) { null }
        if (clip == null || clip.itemCount == 0) return ""
        val text = clip.getItemAt(0).coerceToText(this)?.toString().orEmpty()
        return CODE.find(text)?.groupValues?.get(1)?.filter { it.isDigit() }.orEmpty()
    }

    // ---------- Kurzbefehle (lange auf das App-Symbol drücken) ----------

    private fun publishShortcuts() {
        fun shortcut(id: String, short: Int, long: Int, icon: Int, url: String) =
            ShortcutInfoCompat.Builder(this, id)
                .setShortLabel(getString(short))
                .setLongLabel(getString(long))
                .setIcon(IconCompat.createWithResource(this, icon))
                .setIntent(Intent(Intent.ACTION_VIEW, url.toUri(), this, MainActivity::class.java))
                .build()
        try {
            ShortcutManagerCompat.setDynamicShortcuts(
                this,
                listOf(
                    shortcut("karte", R.string.shortcut_map_short, R.string.shortcut_map_long, R.drawable.ic_shortcut_map, START_URL),
                    shortcut("nah", R.string.shortcut_near_short, R.string.shortcut_near_long, R.drawable.ic_shortcut_near, "$START_URL#nah"),
                    shortcut("hier", R.string.shortcut_here_short, R.string.shortcut_here_long, R.drawable.ic_shortcut_here, "$START_URL#hier"),
                ),
            )
        } catch (e: Exception) { /* Kurzbefehle sind nur ein Extra */ }
    }

    // ---------- Widget „Durchfahrt in der Nähe“ ----------
    // Ablauf: Standort holen (nur jetzt, App im Vordergrund) → Website fragen (window.glNearby) →
    // Antwort über GLNative → kleine Liste speichern (WidgetStore) → Widget neu zeichnen.
    // Keine Ortung im Hintergrund: Ohne App-Nutzung bleibt das Widget beim letzten Stand.

    private fun hasWidget(): Boolean = try {
        AppWidgetManager.getInstance(this).getAppWidgetIds(ComponentName(this, NearbyWidgetReceiver::class.java)).isNotEmpty()
    } catch (e: Exception) { false }

    /** Knopf „Aktualisieren“ im Widget: Standort holen, Liste neu berechnen, danach zurück zum Startbildschirm. */
    private fun startWidgetRefreshIfAsked(intent: Intent?) {
        // MainActivity ist exportiert, jede App kann ihr diese Aktionen schicken. Der Eingang des Widgets ist es nicht.
        if (intent?.component?.className != NearbyWidget.ENTRY) return
        when (intent.action) {
            NearbyWidget.ACTION_REFRESH -> startWidgetRefresh(false)
            // Aus der Liste der letzten Apps geöffnet: nicht ungefragt noch einmal losfahren.
            NearbyWidget.ACTION_DRIVE -> if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) startWidgetRefresh(true)
        }
    }

    private fun startWidgetRefresh(driveAsked: Boolean) {
        val drive = driveAsked || stationsMissing()   // „Aktualisieren“, bevor die Lader der Fahrt da sind: die zuerst
        if (webDestroyed) { refreshAfterRecreate = if (drive) NearbyWidget.ACTION_DRIVE else NearbyWidget.ACTION_REFRESH; return }   // wird gerade neu aufgebaut, siehe onRenderProcessGone
        widgetRefresh = true
        sentHome = false
        driveStart = drive
        askedAll = drive
        widgetPageLoaded = false
        widgetLocation = null
        widgetAsked = null
        if (mainFrameFailed) loadMapForWidget()   // zuletzt ohne Netz: Seite neu laden statt auf sie zu warten
        handler.removeCallbacks(widgetTimeout)
        handler.postDelayed(widgetTimeout, if (drive) 90_000 else 45_000)   // Fahrt-Modus lädt die Lader aller Länder
        val ask = mutableListOf<String>()
        if (if (drive) !DriveService.hasPreciseLocation(this) else !hasLocationPermission()) {
            ask += Manifest.permission.ACCESS_FINE_LOCATION
            ask += Manifest.permission.ACCESS_COARSE_LOCATION
        }
        // Für die Benachrichtigung „Fahrt aktiv“ mit dem Knopf „Beenden“
        if (drive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) ask += Manifest.permission.POST_NOTIFICATIONS
        if (ask.isNotEmpty()) askLocationForWidget.launch(ask.toTypedArray())
        else if (drive) beginDrive()
        else locateForWidget(fresh = true)
    }

    /**
     * Den Dienst sofort starten, solange die App sicher sichtbar ist, und erst danach die Lader laden:
     * So läuft die Fahrt auch dann, wenn man gleich zum Navi wechselt.
     */
    private fun beginDrive() {
        lifecycleScope.launch {
            withResumed {
                when {
                    !driveStart -> Unit
                    !DriveService.hasPreciseLocation(this@MainActivity) -> failDrive(R.string.drive_precise)
                    !DriveService.canNotify(this@MainActivity) -> failDrive(R.string.drive_notify)
                    DriveService.provider(this@MainActivity) == null -> failDrive(R.string.drive_gps_off)
                    !DriveService.start(this@MainActivity) -> failDrive(R.string.widget_failed)
                    else -> { loadStations(); goHome() }   // der Dienst hält die App wach, die Lader laden im Hintergrund
                }
            }
        }
    }

    /**
     * Alle grünen Lader für den Fahrt-Modus holen. Der eigene Standort wird dafür nicht gebraucht (den hat der Dienst):
     * Die Website bekommt nur die Mitte Deutschlands. So klappt es auch, wenn man schon beim Navi ist.
     */
    private fun loadStations() {
        widgetLocation = Location("").apply { latitude = 51.0; longitude = 10.0 }
        askedAll = true
        askWebForWidget()
    }

    private fun failDrive(message: Int) {
        widgetRefresh = false
        driveStart = false
        if (DriveService.running) DriveService.stop(this) else WidgetStore.clearStations(this)
        handler.removeCallbacks(widgetTimeout)
        Toast.makeText(this, widgetText(message), Toast.LENGTH_LONG).show()
    }

    private fun loadMapForWidget() {
        widgetPageLoaded = true
        pageReady = false
        offline.visibility = View.GONE
        web.loadUrl(START_URL)
    }

    /** Bei normaler App-Nutzung: nur wenn ein Widget auf dem Startbildschirm liegt und der Standort ohnehin erlaubt ist. */
    private fun updateWidgetOnUse() {
        if (widgetRefresh) return
        if (stationsMissing()) { loadStations(); return }
        if (!hasWidget() || !hasLocationPermission()) return
        askedAll = false
        locateForWidget(fresh = false)
    }

    /**
     * Standort einmalig holen, nur solange die App offen ist.
     * fresh = false: ein höchstens 15 Minuten alter, schon bekannter Standort reicht; sonst höchstens 2 Minuten
     * (eine neue Ortung kann im Gebäude bis zu 30 Sekunden dauern).
     */
    @SuppressLint("MissingPermission")
    private fun locateForWidget(fresh: Boolean) {
        val lm = getSystemService(LocationManager::class.java) ?: return finishWidgetRefresh(false)
        try {
            val last = lm.getProviders(true).mapNotNull { lm.getLastKnownLocation(it) }.maxByOrNull { it.time }
            val maxAge = (if (fresh) 2 else 15) * 60_000L
            if (last != null && System.currentTimeMillis() - last.time < maxAge) { onWidgetLocation(last); return }
            val providers = lm.getProviders(true)
            val provider = when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER in providers -> LocationManager.FUSED_PROVIDER
                LocationManager.NETWORK_PROVIDER in providers -> LocationManager.NETWORK_PROVIDER
                LocationManager.GPS_PROVIDER in providers -> LocationManager.GPS_PROVIDER
                else -> { if (last != null) onWidgetLocation(last) else finishWidgetRefresh(false); return }
            }
            LocationManagerCompat.getCurrentLocation(lm, provider, CancellationSignal(), ContextCompat.getMainExecutor(this)) { loc ->
                when {
                    loc != null -> onWidgetLocation(loc)
                    last != null -> onWidgetLocation(last)
                    !askedAll -> finishWidgetRefresh(false)
                }
            }
        } catch (e: SecurityException) { finishWidgetRefresh(false) }
    }

    private fun onWidgetLocation(loc: Location) {
        if (askedAll) return   // inzwischen wurde „Fahrt starten“ getippt
        if (!widgetRefresh) {
            // Bei normaler Nutzung nicht ständig neu rechnen: nur wenn älter als 10 Minuten oder mehr als 1 km entfernt.
            val snap = WidgetStore.load(this)
            if (snap != null && System.currentTimeMillis() - snap.time < 10 * 60_000) {
                val d = FloatArray(1)
                Location.distanceBetween(snap.lat, snap.lon, loc.latitude, loc.longitude, d)
                if (d[0] < 1000) return
            }
        }
        widgetLocation = loc
        // Der Standort ist da, nur dafür muss die App sichtbar sein. Ist die Karte schon geladen, dauert der Rest
        // nur Sekunden und läuft auch im Hintergrund. Sonst wie bisher erst am Ende zurück.
        if (widgetRefresh && pageReady && !webDestroyed) goHome()
        askWebForWidget()
    }

    /** „Öffnet kurz die App“: zurück zum Startbildschirm, sobald nichts mehr die sichtbare App braucht. */
    private fun goHome() {
        if (sentHome) return
        sentHome = true
        moveTaskToBack(true)
    }

    /**
     * Fahrt läuft, aber die Lader fehlen noch, z. B. weil die App mitten im Laden neu geöffnet wurde
     * (ein Tipp im Widget öffnet sie immer ganz neu): bei jeder Gelegenheit nachholen.
     */
    private fun stationsMissing() = DriveService.running && !WidgetStore.hasStations(this)

    /** Fragt die geladene Website nach den 5 nächsten grünen Ladern. Die Antwort kommt in onWidgetAnswer an. */
    private fun askWebForWidget() {
        val loc = widgetLocation ?: return
        if (!pageReady || webDestroyed) return
        widgetLocation = null
        widgetAsked = loc
        val js = "(function(){if(!window.glNearby||!window.GLNative)return 'no';" +
            // Fahrt-Modus: alle grünen Lader aller Länder, damit die App unterwegs selbst die nächsten findet
            "glNearby(${loc.latitude},${loc.longitude},${if (askedAll) "${WidgetStore.MAX_STATIONS},true" else "5"}).then(function(r){GLNative.postMessage(JSON.stringify({type:'nearby',r:r}));}," +
            "function(){GLNative.postMessage(JSON.stringify({type:'nearby',r:null}));});" +
            "return 'ok';})()"
        web.evaluateJavascript(js) { result ->
            if (result == "\"ok\"" || widgetAsked !== loc || webDestroyed) return@evaluateJavascript
            // 'no': Nur die Karte mit ?app=1 kennt die Funktion, Unterseiten wie /autobahn/ nicht.
            // Beim „Aktualisieren“ dann einmal die Karte laden; onPageFinished fragt danach erneut.
            widgetAsked = null
            if (!widgetRefresh) return@evaluateJavascript
            if (widgetPageLoaded) finishWidgetRefresh(false)
            else { widgetLocation = loc; loadMapForWidget() }
        }
    }

    private fun onWidgetAnswer(json: String?) {
        val loc = widgetAsked ?: return   // nur Antworten auf eine eigene Frage annehmen
        widgetAsked = null
        val r = try { JSONObject(json ?: return).getJSONObject("r") } catch (e: Exception) { finishWidgetRefresh(false); return }
        if (askedAll) {
            // Nicht mehr, wenn inzwischen „Beenden“ getippt wurde. Die 5 nächsten rechnet der Dienst selbst aus.
            val ok = DriveService.running && WidgetStore.saveStations(this, r)
            if (ok) DriveService.stationsReady(this)
            finishWidgetRefresh(ok)
            return
        }
        if (!WidgetStore.save(this, loc.latitude, loc.longitude, r)) { finishWidgetRefresh(false); return }
        lifecycleScope.launch {
            try { NearbyWidget.refreshAll(applicationContext) } catch (e: Exception) { /* Widget zeichnet sich beim nächsten Mal */ }
            if (widgetRefresh) finishWidgetRefresh(true)
        }
    }

    // ---------- Android Auto (nur mit dem Bauschalter AUTO): Lader-Liste holen, siehe AUTO.md ----------

    /** Einmal am Tag alle Lader holen, die auch der Fahrt-Modus bekommt. Ohne Standort: Die Website bekommt nur die Mitte Deutschlands. */
    private fun askWebForAuto() {
        if (autoAsked || webDestroyed || !WidgetStore.autoListDue(this)) return
        autoAsked = true
        autoWaiting = true
        // Nur vollständig: Fehlen die Bewertungen oder ein Land (schlechtes Netz), kommt null. GL_PRO gibt es nur mit dem Bauschalter PRO.
        val js = "(async function(){var P=window.GL_PRO,A='ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');if(!window.glNearby||!P||!window.GLNative)return;" +
            "var r=await glNearby(51,10,${WidgetStore.MAX_STATIONS},true);" +
            "var ok=r.list.length>0&&!!P.CFG.supabaseUrl&&!!window.supabase&&!!P.bewertung(r.list[0].k)&&A.every(function(a){return A.every(function(b){return P.geladen(a+b);});});" +
            "GLNative.postMessage(JSON.stringify({type:'auto',r:ok?r:null}));})()"
        web.evaluateJavascript(js, null)   // keine Antwort (Unterseite, kein Netz): beim nächsten Laden der Karte wieder
    }

    private fun onAutoAnswer(json: String?) {
        if (!autoWaiting) return   // nur Antworten auf eine eigene Frage annehmen
        autoWaiting = false
        val app = applicationContext
        val time = autoPageTime
        lifecycleScope.launch(Dispatchers.IO) {
            val ok = try { WidgetStore.saveForAuto(app, JSONObject(json ?: "").getJSONObject("r"), time) } catch (e: Exception) { false }
            if (BuildConfig.DEBUG) android.util.Log.d("GLAuto", if (ok) "Liste gespeichert" else "Liste nicht übernommen")
        }
    }

    private fun finishWidgetRefresh(ok: Boolean) {
        if (!widgetRefresh) return
        val ended = driveStart && !DriveService.running   // während des Ladens schon wieder beendet
        if (driveStart && !ok && !ended) { failDrive(R.string.widget_failed); return }
        val done = if (driveStart) R.string.drive_started else R.string.widget_updated
        driveStart = false
        widgetRefresh = false
        handler.removeCallbacks(widgetTimeout)
        if (ended) return
        Toast.makeText(this, widgetText(if (ok) done else R.string.widget_failed), Toast.LENGTH_SHORT).show()
        if (ok) goHome()
    }

    private fun widgetText(id: Int): String = WidgetStore.localized(this).getString(id)

    /** Sprachwahl der Website (DE/EN-Knopf, localStorage „gl-lang“) für das Widget übernehmen. */
    private fun syncWidgetLanguage() {
        web.evaluateJavascript("(function(){try{return JSON.parse(localStorage.getItem('gl-lang'));}catch(e){return null;}})()") { result ->
            val lang = result?.trim('"')?.takeIf { it == "de" || it == "en" }   // null = wie das Handy
            if (!WidgetStore.saveLanguage(this, lang) || !hasWidget()) return@evaluateJavascript
            lifecycleScope.launch {
                try { NearbyWidget.refreshAll(applicationContext) } catch (e: Exception) { /* Widget zeichnet sich beim nächsten Mal */ }
            }
        }
    }

    // ---------- Aus Google Maps teilen ----------

    /**
     * Geteilter Text: Google Maps schickt ihn als formatierten Text (CharSequence), nicht als String –
     * getStringExtra liefert dann nichts. Darum Text, Betreff und ClipData zusammennehmen.
     */
    private fun sharedText(intent: Intent): String {
        val parts = mutableListOf<String>()
        intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.let { parts += it.toString() }
        intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.let { parts += it.toString() }
        intent.clipData?.let { clip -> for (i in 0 until clip.itemCount) clip.getItemAt(i).coerceToText(this)?.let { parts += it.toString() } }
        val text = parts.filter { it.isNotBlank() }.distinct().joinToString("\n")
        if (isDebug()) android.util.Log.d("GLShare", "geteilt: " + text.replace("\n", " | "))
        return text
    }

    /**
     * Geteilter Ort: Koordinaten erkennen (bei Kurzlinks über die Weiterleitungen von Google) und die Karte mit
     * #at=Breite,Länge öffnen – liegt dort eine Station, öffnet die Website direkt ihre Bewertung.
     * Ohne Koordinaten (Google gibt sie ohne Cookies oft nicht heraus): Adresse und Namen als #such=… an die
     * Website geben – sie sucht die Station über Betreiber/Name und Postleitzahl/Ort.
     */
    private fun openSharedPlace(text: String) {
        MapsLink.coords(text)?.let { showPlace(it); return }
        val short = MapsLink.shortLink(text)
        if (short == null) { findByText(null, text); return }
        Toast.makeText(this, R.string.place_resolving, Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val (place, name) = withContext(Dispatchers.IO) {
                try { MapsLink.resolve(short) } catch (e: Exception) { null to null }
            }
            if (place != null) showPlace(place) else findByText(name, text)
        }
    }

    private fun showPlace(p: MapsLink.Place) =
        showUrl("$START_URL#at=" + String.format(java.util.Locale.ROOT, "%.5f,%.5f", p.lat, p.lon))

    /** [address] z. B. „Mer, A9, 06682 Stößen“ aus der Maps-Adresse, dazu der Name aus dem geteilten Text. */
    private fun findByText(address: String?, text: String) {
        val query = listOfNotNull(address, MapsLink.textName(text)).distinct().joinToString(", ").take(250)
        if (query.isBlank()) { Toast.makeText(this, R.string.no_link_found, Toast.LENGTH_LONG).show(); return }
        showUrl("$START_URL#such=" + Uri.encode(query))
    }

    private fun showUrl(url: String) {
        // post: erst nach dem Start-Laden in onCreate, damit die Startseite den Ort nicht überschreibt
        if (pageReady) open(url) else web.post { if (!webDestroyed) web.loadUrl(url) }
    }

    // ---------- Nur Debug-Version: Testhilfen ----------

    private fun isDebug() = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

    /**
     * Debug-Version: app.js, die Startseite (index.html) und style.css von https://gespann-lader.de durch die
     * mitgelieferte Fassung aus dem Repo ersetzen (assets/webtest/, siehe app/build.gradle). Alles andere kommt
     * weiter live von gespann-lader.de. Die Release-Version hat diese Dateien nicht und lädt immer die Live-Fassung.
     */
    private fun testAppJs(uri: Uri): WebResourceResponse? {
        if (!isDebug() || !isOwn(uri)) return null
        val (file, type) = when (uri.path) {
            "/app.js" -> "app.js" to "text/javascript"
            "/style.css" -> "style.css" to "text/css"
            "/pro.js" -> "pro.js" to "text/javascript"
            "/pro.css" -> "pro.css" to "text/css"
            "/", "/index.html" -> "index.html" to "text/html"
            else -> return null
        }
        return try {
            WebResourceResponse(type, "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store"), assets.open("webtest/$file"))
        } catch (e: Exception) { null }
    }

    /** Debug-Version, vom PC aus: adb shell am start -a de.gespannlader.app.PIN_WIDGET … → „Widget hinzufügen?“ */
    private fun pinWidgetIfAsked(intent: Intent?) {
        if (!isDebug() || intent?.action != ACTION_PIN_WIDGET || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            AppWidgetManager.getInstance(this).requestPinAppWidget(ComponentName(this, NearbyWidgetReceiver::class.java), null, null)
        } catch (e: Exception) { /* Launcher kann das nicht */ }
    }

    // ---------- Hilfsfunktionen und Lebenszyklus ----------

    private fun hasLocationPermission() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun versionName(): String = try {
        @Suppress("DEPRECATION")
        packageManager.getPackageInfo(packageName, 0).versionName ?: "0"
    } catch (e: Exception) { "0" }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!webDestroyed) web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (!webDestroyed) web.onResume()
        // Hat Android die App während einer Fahrt beendet, zeigt das Widget sie noch als aktiv: aufräumen.
        if (!DriveService.running && WidgetStore.hasStations(this)) {
            WidgetStore.clearStations(this)
            lifecycleScope.launch { try { NearbyWidget.refreshAll(applicationContext) } catch (e: Exception) { /* beim nächsten Mal */ } }
        }
        updateWidgetOnUse()
    }

    override fun onPause() {
        if (!webDestroyed) web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacks(widgetTimeout)
        if (!webDestroyed) {
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
            webDestroyed = true
        }
        super.onDestroy()
    }

    companion object {
        /** „Aktualisieren“ nach einem Absturz der WebView fortsetzen (bewusst nur im Speicher, nicht über einen Neustart). */
        private var refreshAfterRecreate: String? = null

        private const val HOST = "gespann-lader.de"
        private const val ORIGIN = "https://$HOST"
        const val START_URL = "$ORIGIN/?app=1"
        private const val ACTION_PIN_WIDGET = "de.gespannlader.app.PIN_WIDGET"
        private val LINK = Regex("""https?://(www\.)?gespann-lader\.de[^\s"'<>]*""", RegexOption.IGNORE_CASE)

        /** Anmeldecode: 6–10 Ziffern, auch mit Leerzeichen/Bindestrich dazwischen (z. B. „123 456“). */
        private val CODE = Regex("""(?<!\d)(\d(?:[ -]?\d){5,9})(?!\d)""")

        /**
         * Läuft in der Website (nur gespann-lader.de), Verbindung zur App über GLNative:
         * - navigator.share → Android-Teilen-Menü
         * - window.glReadClipboard() → Anmeldecode aus der Zwischenablage (für den „Einfügen“-Knopf)
         */
        private const val BRIDGE_SCRIPT = """
            (function () {
              if (!window.GLNative) return;
              if (!navigator.share) {
                var share = function (d) {
                  d = d || {};
                  try {
                    GLNative.postMessage(JSON.stringify({ title: String(d.title || ''), text: String(d.text || ''), url: String(d.url || '') }));
                    return Promise.resolve();
                  } catch (e) { return Promise.reject(e); }
                };
                try { Object.defineProperty(navigator, 'share', { value: share, configurable: true }); } catch (e) { navigator.share = share; }
                if (!navigator.canShare) navigator.canShare = function () { return true; };
              }
              window.glReadClipboard = function () {
                return new Promise(function (resolve) {
                  var done = function (e) {
                    var d; try { d = JSON.parse(e.data); } catch (x) { return; }
                    if (!d || d.type !== 'clip') return;
                    GLNative.removeEventListener('message', done);
                    resolve(String(d.text || ''));
                  };
                  GLNative.addEventListener('message', done);
                  try { GLNative.postMessage(JSON.stringify({ type: 'clip' })); } catch (e) { GLNative.removeEventListener('message', done); resolve(''); }
                });
              };
            })();
        """
    }
}
