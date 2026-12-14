package de.gespannlader.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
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
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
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
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        urlFromIntent(intent)?.let { open(it) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        // Nur in der Debug-Version: Seite mit chrome://inspect am PC untersuchen können.
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true          // Filter, Sprache und Anmeldung der Website (localStorage)
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // Kennung für die Website, z. B. für passende Hinweistexte in der App
            userAgentString = "$userAgentString GespannLaderApp/${versionName()}"
        }

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.isForMainFrame && handleNavigation(request.url)

            @Deprecated("Nur für Android 6 (API 23)")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                handleNavigation(url.toUri())

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                mainFrameFailed = false
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) mainFrameFailed = true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                offline.visibility = if (mainFrameFailed) View.VISIBLE else View.GONE
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                backCallback.isEnabled = view.canGoBack()
            }

            // Stürzt der Browser-Teil der WebView ab, die Seite neu aufbauen statt die App zu beenden.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                webDestroyed = true
                recreate()
                return true
            }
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
                    if (data != null && data.contains("\"type\":\"clip\"")) {
                        reply.postMessage(JSONObject().put("type", "clip").put("text", codeFromClipboard()).toString())
                    } else {
                        shareFromWeb(data)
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
        try {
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
                val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
                val link = LINK.find(text)?.value?.trimEnd('.', ',', ';', ':', '!', '?', ')', ']')
                if (link == null) {
                    Toast.makeText(this, R.string.no_link_found, Toast.LENGTH_LONG).show()
                    return null
                }
                return appUrl(link.toUri())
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
            sameDoc -> web.evaluateJavascript(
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
        val body = listOf(o.optString("text"), o.optString("url")).filter { it.isNotBlank() }.joinToString("\n")
        if (body.isBlank()) return
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, body)
        o.optString("title").takeIf { it.isNotBlank() }?.let { send.putExtra(Intent.EXTRA_SUBJECT, it) }
        val chooser = Intent.createChooser(send, getString(R.string.share_chooser))
        // Die App selbst nicht als Ziel anbieten
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(this, MainActivity::class.java)))
        }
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
    }

    override fun onPause() {
        if (!webDestroyed) web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        if (!webDestroyed) {
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
            webDestroyed = true
        }
        super.onDestroy()
    }

    companion object {
        private const val HOST = "gespann-lader.de"
        private const val ORIGIN = "https://$HOST"
        const val START_URL = "$ORIGIN/?app=1"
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
