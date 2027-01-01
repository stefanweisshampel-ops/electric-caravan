/* Gespann-Lader – Web-App
 * Karte: MapLibre GL + OpenFreeMap · Bewertungen: Supabase (oder Demo-Modus im Browser)
 */
(function () {
  'use strict';
  const CFG = window.GL_CONFIG || {};
  // Sprache: Deutsch für deutschsprachige Browser (de, de-AT, de-CH), sonst Englisch; umschaltbar im Info-Fenster
  // /en/ (von tools/build_pages.py aus index.html erzeugt) ist immer Englisch, die Adresse geht vor.
  const EN_URL = /\/en\/(index\.html)?$/.test(location.pathname);
  const BASE = location.pathname.replace(/(en\/)?(index\.html)?$/, '');  // Ordner der Startseite; Daten liegen immer dort, auch für /en/
  const LANG = EN_URL ? 'en' : (() => { let l = null; try { l = JSON.parse(localStorage.getItem('gl-lang')); } catch (e) { /* egal */ } return l === 'de' || l === 'en' ? l : (/^de\b/i.test(navigator.language || 'de') ? 'de' : 'en'); })();
  const L = (de, en) => (LANG === 'en' ? en : de);
  // Sprache wechseln: im Web hat Englisch die eigene Adresse /en/, die App bleibt auf ihrer Startadresse (/?app=1)
  function switchLang(to) {
    try { localStorage.setItem('gl-lang', JSON.stringify(to)); } catch (x) { /* egal */ }
    const path = BASE + (to === 'en' && !LOGIN_IN_APP ? 'en/' : '');
    if (path === location.pathname) location.reload(); else location.assign(path + location.search + location.hash);
  }
  document.documentElement.lang = LANG;
  // Feste Texte in index.html: Elemente mit data-en (Inhalt), data-en-ph (Platzhalter), data-en-al (aria-label)
  function applyLang() {
    if (LANG === 'en') {
      document.querySelectorAll('[data-en]').forEach((el) => { el.innerHTML = el.getAttribute('data-en'); });
      document.querySelectorAll('[data-en-ph]').forEach((el) => { el.placeholder = el.getAttribute('data-en-ph'); });
      document.querySelectorAll('[data-en-al]').forEach((el) => { el.setAttribute('aria-label', el.getAttribute('data-en-al')); });
    }
    const sw = document.getElementById('langsw');
    if (sw) {
      sw.innerHTML = LANG === 'en' ? 'Language: <b>English</b> · <a href="#" data-lang="de">Deutsch</a>' : 'Sprache: <b>Deutsch</b> · <a href="#" data-lang="en">English</a>';
      sw.querySelector('a').addEventListener('click', (e) => { e.preventDefault(); switchLang(e.target.dataset.lang); });
    }
  }
  // Schwebender Sprachknopf rechts unten über der Karte (auf dem Handy oberhalb der Liste)
  function setupLangBtn() {
    const b = document.getElementById('langbtn'), sh = document.getElementById('sheet');
    if (!b) return;
    b.textContent = LANG === 'en' ? 'DE' : 'EN';
    b.title = LANG === 'en' ? 'Auf Deutsch anzeigen' : 'Show in English';
    b.addEventListener('click', () => switchLang(LANG === 'en' ? 'de' : 'en'));
    const place = () => {
      const wide = window.innerWidth >= 900;
      b.style.bottom = (wide || !sh ? 24 : Math.round(sh.getBoundingClientRect().height) + 12) + 'px';
    };
    place();
    window.addEventListener('resize', place);
    if (sh && window.ResizeObserver) new ResizeObserver(place).observe(sh);
  }
  const langInit = () => { applyLang(); setupLangBtn(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', langInit); else langInit();

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/aa/g, 'a').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ı/g, 'i').replace(/œ/g, 'o')  // DK: Køge = Koge, Århus = Aarhus
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
  // Adresssuche: „Hauptstraße“, „Hauptstr.“ und „Hauptstr“ werden zu „hauptstr“ (Straßburg bleibt Straßburg)
  const streetNorm = (t) => t.replace(/strasse\b/g, 'str').replace(/str\./g, 'str');
  const DEC = (x) => (LANG === 'en' ? String(x) : String(x).replace('.', ','));
  const fmtKm = (v) => (v < 10 ? DEC(v.toFixed(1)) : Math.round(v)) + ' km';
  const fmtEur = (v) => (LANG === 'en' ? '€' + v.toFixed(2) : v.toFixed(2).replace('.', ',') + ' €');
  const fmtDate = (t) => { try { return new Date(t).toLocaleDateString(L('de-DE', 'en-GB')); } catch (e) { return ''; } };
  const KX = 111.32 * Math.cos(51 * Math.PI / 180), KY = 110.57;
  const dist = (a, b, c, d) => Math.hypot((a - c) * KY, (b - d) * KX);
  const COLORS = { ja: '#1f8f4e', rangieren: '#17a7b5', eng: '#d48806', nein: '#cf3d3d', ungeeignet: '#24292f', open: '#3a6ea5', truck: '#9aa1a9' };
  const OVERVIEW_GREY = '#c3c8ce'; // unbewertete Stationen auf der Übersichtskarte (unter Zoom 8)
  const STATUS_TXT ={ ja: L('Durchfahrt möglich', 'Drive-through possible'), rangieren: L('Ohne Abkoppeln, rangieren nötig', 'No unhitching, manoeuvring needed'), eng: L('Nur wenn wenig los', 'Only when quiet'), nein: L('Abkoppeln nötig', 'Unhitching needed'), ungeeignet: L('Ungeeignet für Gespanne', 'Unsuitable for trailers') };
  let toastT = null;
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch (e) { /* egal */ } }
  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, ms || 2800);
  }
  function store(k, v) {
    try {
      if (v === undefined) return JSON.parse(localStorage.getItem(k));
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) { return null; }
    return null;
  }
  function debounce(fn, ms) { let t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  async function fetchJson(url, ms) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tm = ctl ? setTimeout(() => ctl.abort(), ms || 15000) : null;
    try {
      const r = await fetch((/^https?:/.test(url) ? '' : BASE) + url, ctl ? { signal: ctl.signal } : {});
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return await r.json();
    } finally { if (tm) clearTimeout(tm); }
  }

  // ---------- state ----------
  const DEFAULTS = { minKw: 100, hide: '', hideTruck: true, mw: false, term: false, rest: false, op: '', maxPrice: null, hideUnknown: false, adac: true, motion: false, enbwm: false };
  // v5: Preisfilter standardmäßig aus (neue Nutzer vermissten sonst IONITY & Co.). Aus v4 wird 0,62 € (der alte
  // Standard, ließ sich nicht bewusst wählen) zu „egal“, andere Preisgrenzen bleiben.
  const F = Object.assign({}, DEFAULTS, store('gl-filter-v5') || (() => { const o = store('gl-filter-v4'); if (o && o.maxPrice === 0.62) o.maxPrice = null; return o; })() || {});
  // Bewertungsfilter: früher ein Auswahlknopf (stat), jetzt einzeln ausblendbare Farben (hide)
  const ST_KEYS = ['ja', 'rangieren', 'eng', 'nein', 'ungeeignet', 'open'];
  const ST_LABEL = { ja: L('Durchfahrt', 'Drive-through'), rangieren: L('Ohne Abkoppeln, rangieren', 'No unhitching, manoeuvring'), eng: L('Nur wenn wenig los', 'Only when quiet'), nein: L('Abkoppeln', 'Unhitch'), ungeeignet: L('Ungeeignet für Gespanne', 'Unsuitable for trailers'), open: L('Noch nicht bewertet', 'Not rated yet') };
  if ('stat' in F) { F.hide = ({ ja: 'eng,nein,ungeeignet,open', offen: 'ja,eng,nein,ungeeignet', 'ohne-nein': 'nein,ungeeignet' })[F.stat] || ''; delete F.stat; }
  let HIDs = null, HID = new Set();
  function hidden() { if (HIDs !== F.hide) { HIDs = F.hide; HID = new Set(F.hide ? F.hide.split(',') : []); } return HID; }
  let sites = [], places = [], placesIn = new Set(), axes = {}, MW = [], STAND = {}, PSTAND = '';
  // Länder aus amtlichen Registern: Quelle (Spalte 14) → Angabe in Detailansicht und Infobereich
  const REG = {
    eipa: { de: 'amtliches Register EIPA, Urząd Dozoru Technicznego (Polen)', en: 'official register EIPA, Urząd Dozoru Technicznego (Poland)', price: true },
    mpo: { de: 'Ministerstvo průmyslu a obchodu (MPO), amtliches Verzeichnis öffentlicher Ladestationen', en: 'Ministerstvo průmyslu a obchodu (MPO), official list of public charging stations' },
    dgt: { de: 'Nationaler Zugangspunkt Spanien (DGT, Daten des Energieministeriums MITECO)', en: 'Spanish National Access Point (DGT, data from the energy ministry MITECO)' },
    irve: { de: 'Base nationale IRVE, Nationaler Zugangspunkt Frankreich (transport.data.gouv.fr, Licence Ouverte 2.0)', en: 'Base nationale IRVE, French National Access Point (transport.data.gouv.fr, Licence Ouverte 2.0)' },
    bfe: { de: 'Bundesamt für Energie BFE, ich-tanke-strom.ch', en: 'Swiss Federal Office of Energy SFOE, ich-tanke-strom.ch', price: true },
    lakd: { de: 'Nationaler Zugangspunkt Litauen (Via Lietuva/LAKD); ohne Adressen, angegeben ist der nächste Ort', en: 'Lithuanian National Access Point (Via Lietuva/LAKD); no addresses, the nearest town is shown' },
    nobil: { de: '<a href="https://nobil.no/" target="_blank" rel="noopener">NOBIL</a> – Ladestationsdatenbank für Norwegen und Schweden, gepflegt von Norsk elbilforening im Auftrag von Enova und von der schwedischen Energiebehörde Energimyndigheten (<a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener">CC BY 4.0</a>), ohne Preisangaben', en: '<a href="https://nobil.no/" target="_blank" rel="noopener">NOBIL</a> – charging station database for Norway and Sweden, maintained by the Norwegian EV Association on behalf of Enova and by the Swedish Energy Agency (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>), no price data' },
    ecomovement: { de: 'Nationaler Zugangspunkt Belgien (transportdata.be), Daten ausgewählter Betreiber über Eco-Movement', en: 'Belgian National Access Point (transportdata.be), data of selected operators via Eco-Movement', price: true },
    fintraffic: { de: 'Nationaler Zugangspunkt Finnland (Fintraffic/Digitraffic, CC BY 4.0)', en: 'Finnish National Access Point (Fintraffic/Digitraffic, CC BY 4.0)', price: true },
    myfah: { de: 'Register M.Y.F.A.H., griechisches Verkehrsministerium (<a href="https://data.gov.gr/dataset/dimosios-prosvasima-simeia-fortisis" target="_blank" rel="noopener">data.gov.gr</a>, CC BY 4.0)', en: 'official register M.Y.F.A.H., Greek Ministry of Transport (<a href="https://data.gov.gr/dataset/dimosios-prosvasima-simeia-fortisis" target="_blank" rel="noopener">data.gov.gr</a>, CC BY 4.0)', price: true },
    tii: { de: 'Transport Infrastructure Ireland (TII), <a href="https://www.zevi.ie/data-exchange-platform-dxp-api-service" target="_blank" rel="noopener">Data Exchange Platform</a> (CC BY 4.0)', en: 'Transport Infrastructure Ireland (TII), <a href="https://www.zevi.ie/data-exchange-platform-dxp-api-service" target="_blank" rel="noopener">Data Exchange Platform</a> (CC BY 4.0)', price: true },
    // nur einzelne Standorte in Ländern mit dünnen OpenStreetMap-Daten (Balkan), siehe tools/build_ocm.py
    ocm: { de: '<a href="https://openchargemap.org/" target="_blank" rel="noopener">Open Charge Map</a> (CC BY 4.0), von Freiwilligen gepflegt', en: '<a href="https://openchargemap.org/" target="_blank" rel="noopener">Open Charge Map</a> (CC BY 4.0), maintained by volunteers' },
    pcpr: { de: 'offene Daten der Betreiber nach den britischen Public Charge Point Regulations 2023 (u. a. BP Pulse, Osprey, ChargePlace Scotland, GeniePoint, Evolt; Open Government Licence v3.0)', en: 'operator open data under the UK Public Charge Point Regulations 2023 (including BP Pulse, Osprey, ChargePlace Scotland, GeniePoint, Evolt; Open Government Licence v3.0)', price: true },
  };
  const grid = new Map();
  const siteByKey = new Map();
  const AS = new Set();
  let map = null, mapReady = false, hasGlyphs = true;
  let route = null, detail = null, pending = null, saving = false;
  let spende = null;  // Verbrauch spenden, nur in der App und mit Schalter, siehe startSpende
  let pro = null;  // Routenplanung (pro.js), nur in der App mit eigener Kennung, siehe startPro
  // backend
  let backend = 'demo', sb = null, user = null;
  let ratedSites = new Set();   // sites with community stats
  let mineSites = new Set();    // sites with own rating
  let notesCache = new Map();   // Standort-Schlüssel -> [{status,note,updated_at,is_mine}]

  // ---------- data ----------
  const keyOf = (cc, lat, lon) => cc + '-' + lat.toFixed(4) + '_' + lon.toFixed(4);
  const cellOf = (lat, lon) => Math.round(lat / 0.01) + ':' + Math.round(lon / 0.01);

  function decodeCountry(cc, d, removed) {
    if (d.stand) STAND[cc] = d.stand;
    PSTAND = d.priceStand || PSTAND;
    Object.assign(axes, d.axes || {});
    const prices = d.prices || [], adac = d.adac || {}, motion = d.motion || {}, enbwm = d.enbwm || {}, opPrice = d.opPrice || [];
    if (d.places && d.places.length) { placesIn.add(cc); d.places.forEach((p) => places.push([p[0], p[1], p[2], p[3], p[4], cc])); }
    d.sites.forEach((r) => {
      if (removed && removed.has(keyOf(cc, r[0], r[1]))) return;  // laut Nutzermeldung abgebaut
      const fl = r[8];
      const A = {}; (r[12] || []).forEach(([a, p]) => { A[a] = p; AS.add(a); });
      const pi = opPrice[r[2]];
      const s = {
        i: sites.length, cc, lat: r[0], lon: r[1], op: d.ops[r[2]], name: r[3], addr: r[4], extra: r[5], kw: r[6], n: r[7],
        ccs: !!(fl & 1), cha: !!(fl & 2), mcs: !!(fl & 4), term: !!(fl & 8), h24: !!(fl & 16), truck: !!(fl & 32),
        rest: !!(fl & 64), tnear: !!(fl & 128), hours: r[9], since: r[10], mw: r[11], A,
        price: pi >= 0 ? prices[pi] : null, adac: pi >= 0 && adac[prices[pi].k] != null ? adac[prices[pi].k] : null,
        motion: pi >= 0 && motion[prices[pi].k] != null ? motion[prices[pi].k] : null,
        enbwm: pi >= 0 && enbwm[prices[pi].k] != null ? enbwm[prices[pi].k] : null,
        st: null, stNeu: null, korr: null, statKeys: null, mine: null,
        padhoc: r[13] != null ? r[13] : null,  // NL: Ad-hoc-Preis €/kWh laut NDW
        osm: r[14] === 'osm',
        eipa: r[14] === 'eipa',  // Polen: amtliches Register EIPA
        src: r[14] || '',
        zusatz: r[14] === 'zusatz' ? (d.meta || [])[r[2]] || {} : null,  // DE: Ladepark außerhalb des Registers (data/DE/zusatz.json)  // NL: Tesla-Supercharger aus OpenStreetMap
      };
      s.key = keyOf(cc, s.lat, s.lon);
      const parts = s.addr.split(', ');
      s.city = (parts[parts.length - 1] || '').replace(/^\d{4}\s?[A-Z]{2}\s+|^\d{3}\s\d{2}\s+|^\d{2}-\d{3}\s+|^\d{4,5}\s*/, '');  // DE/AT 12345, NL 1234 AB, CZ 123 45, PL 12-345
      s.search = norm(s.op + ' ' + s.name);
      siteByKey.set(s.key, s);
      const c = cellOf(s.lat, s.lon);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push(s);
      sites.push(s);
    });
  }
  // Lkw-Ladeparks mit Freigabe für Pkw mit Anhänger (data/DE/lkw-ausnahmen.json):
  // trotz Lkw-Filter sichtbar; ohne Bewertung türkis (lange Stellplätze, rangieren), siehe truckPkw.
  // Mit "durchfahrt": true bestätigt der Betreiber die Durchfahrt → grün „laut Betreiber“ statt türkis.
  function applyPkwOk(list) {
    ((list && list.sites) || []).forEach((x) => {
      sites.forEach((s) => {
        if (!s.truck || dist(x.lat, x.lon, s.lat, s.lon) >= 0.15) return;
        s.pkwOk = x;
        if (x.durchfahrt && !s.opInfo) s.opInfo = { hinweis: '', quelle: x.quelle, url: x.url };
      });
    });
  }
  const isTruckOnly = (s) => s.truck && !s.pkwOk;
  const hereBtn = '<button class="here" id="here"><b>' + L('Ich bin an einem Lader', 'I’m at a charger') + '</b><span>' + L('Standort bestimmen und direkt bewerten', 'Find my location and rate it right away') + '</span></button>';
  // Zeichenreihenfolge: Bei überlappenden Punkten liegt die günstigste Farbe oben.
  const DRAW_ORDER = { ja: 7, rangieren: 6, eng: 5, nein: 4, open: 3, ungeeignet: 2, truck: 1 };
  // „Ich rangiere sicher mit Anhänger“: eigene Einstellung, kein Filter („Filter zurücksetzen“ lässt sie stehen).
  // An: Türkis (rangieren) zählt wie Grün – über der Preisgrenze sichtbar, obenauf gezeichnet, im Widget und Fahrt-Modus.
  // Aus: Türkis erscheint normal, aber nicht bevorzugt. Dieselbe Regel gilt in der Android-App (android/CLAUDE.md).
  let RANG_OK = !!store('gl-rangier-ok');
  const goodKey = (k) => k === 'ja' || (RANG_OK && k === 'rangieren');
  let AFIR_STAND = '';
  function applyAfir(a) {
    if (!a || !a.s) return;
    AFIR_STAND = a.stand || '';
    Object.keys(a.s).forEach((k) => {
      const s = siteByKey.get(k), v = a.s[k]; if (!s) return;
      s.afir = { tag: v[0], nacht: v[1], fee: v[2], block: v[3], src: a.src[v[4]] || { label: 'Betreiber', lic: '' }, trailer: !!v[5], len: v[6] };
    });
  }
  function nearestSite(lat, lon, maxKm) {
    let best = null, bd = maxKm;
    const cy = Math.round(lat / 0.01), cx = Math.round(lon / 0.01);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      (grid.get((cy + dy) + ':' + (cx + dx)) || []).forEach((s) => {
        const dd = dist(lat, lon, s.lat, s.lon); if (dd < bd) { bd = dd; best = s; }
      });
    }
    return best;
  }
  function siteFor(key, lat, lon) {
    return siteByKey.get(key) || (typeof lat === 'number' && typeof lon === 'number' ? nearestSite(lat, lon, 0.15) : null);
  }

  // ---------- ratings ----------
  const nRatings = (st) => st.ja + st.rangieren + st.eng + st.nein + st.ungeeignet;
  // Geprüfte Korrekturen (data/bewertungs-korrekturen.json): Die Farbe dort schlägt alle Bewertungen vor dem Stichtag „ab“.
  // Gibt es Bewertungen ab diesem Tag (s.stNeu), zählen nur noch diese. Gleiche Regel: regeln.js (Planer) und build_pages.py.
  const korrigiert = (s) => !!(s.korr && s.korr.status);
  const stimmen = (s) => (korrigiert(s) ? s.stNeu : s.st);  // Bewertungen, nach denen sich die Farbe richtet
  const korrAktiv = (s) => korrigiert(s) && !(s.stNeu && nRatings(s.stNeu));
  function applyKorrekturen(list) {
    ((list && list.sites) || []).forEach((x) => {
      let best = null, bd = 0.15;  // nur der nächste passende: In Leonberg liegen zwei Tesla-Standorte keine 150 m auseinander
      sites.forEach((s) => {
        const d = dist(x.lat, x.lon, s.lat, s.lon);
        if (d < bd && (s.op || '').toLowerCase().includes(x.betreiber)) { bd = d; best = s; }
      });
      if (best) best.korr = x;
    });
  }
  // site_stats nennt nur Summen. Liegt die letzte Bewertung nicht vor dem Stichtag, kommen die einzelnen Bewertungen dazu:
  // r.neu = Bewertungen ab dem Stichtag. Schlägt das fehl, bleibt es bei der Korrektur.
  async function neuereStimmen(rows, list, hole) {
    await Promise.all(((list && list.sites) || []).filter((x) => x.status).flatMap((x) => (rows || [])
      .filter((r) => r.last_at >= x.ab && dist(x.lat, x.lon, r.lat, r.lon) < 0.15)
      .map(async (r) => {
        const { data } = await hole(r.site_key);
        if (!data) return;
        r.neu = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 };
        data.forEach((z) => { if (z.updated_at >= x.ab) r.neu[z.status]++; });
      })));
  }
  const inoffiziell = (s) => !!(s.korr && s.korr.inoffiziell) && statusOf(s) === 'ja';
  // Durchfahrt, die erst eine Person gemeldet hat und kein Betreiber bestätigt (wie nurEinmalGruen in regeln.js)
  const einzeln = (s) => statusOf(s) === 'ja' && stimmen(s).ja === 1 && !opTrailer(s);
  const EINZELN_TXT = L('erst 1 Meldung', 'only 1 report');
  const statusText = (s) => STATUS_TXT[statusOf(s)] + (inoffiziell(s) ? L(' (nicht offiziell)', ' (not official)') : '');
  function statusOf(s) {
    const st = stimmen(s);
    if (!st || !nRatings(st)) return korrigiert(s) ? s.korr.status : null;
    const m = Math.max(st.ja, st.rangieren, st.eng, st.nein, st.ungeeignet);
    if (st.ungeeignet === m) return 'ungeeignet';   // bei Gleichstand die vorsichtigere Einschätzung
    if (st.nein === m) return 'nein';
    if (st.eng === m) return 'eng';
    if (st.rangieren === m) return 'rangieren';
    return 'ja';
  }
  // Betreiber meldet "für Pkw mit Anhänger/Wohnwagen geeignet" (AFIR-Daten über die Mobilithek)
  const opTrailer = (s) => !!(s.opInfo || (s.afir && s.afir.trailer));
  // Lkw-Ladepark, der Pkw zulässt und CCS hat: lange Stellplätze, kein Abkoppeln, aber meist rein- und rausrangieren
  // (eigene Ableitung, keine Betreiberangabe) → Türkis. Bestätigt der Betreiber die Durchfahrt (betreiber-angaben,
  // AFIR, „durchfahrt“ in lkw-ausnahmen.json) → Grün. Community-Bewertungen haben immer Vorrang.
  const truckPkw = (s) => !!(s.ccs && ((s.truck && s.pkwOk) || (s.zusatz && s.zusatz.lkwpark)));
  // Betreiberangaben zur Durchfahrt (data/DE/betreiber-angaben.json): grün „laut Betreiber“, Community hat Vorrang.
  function applyOpInfo(list) {
    ((list && list.sites) || []).forEach((x) => {
      sites.forEach((s) => {
        if (dist(x.lat, x.lon, s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(x.betreiber)) s.opInfo = x;
      });
    });
  }
  function effStatus(s) { return statusOf(s) || (opTrailer(s) ? 'ja' : truckPkw(s) ? 'rangieren' : null); }
  const isGood = (s) => goodKey(effStatus(s));
  let KORR = null;  // data/bewertungs-korrekturen.json
  let lastStats = null, lastMine = null;  // für nachgeladene Standorte (Österreich) erneut anwenden
  function applyStats(rows) {
    lastStats = rows;
    (rows || []).forEach((r) => { if (/^AT-/.test(r.site_key) && !siteFor(r.site_key, r.lat, r.lon)) atPlaceholder(r); });
    ratedSites.forEach((s) => { s.st = null; s.stNeu = null; s.statKeys = null; });
    ratedSites = new Set();
    // Alle Schlüssel eines Standorts zusammenzählen: Nach einer Koordinatenkorrektur liegen ältere Stimmen noch unter dem
    // alten Schlüssel und zählen weiter (wie in build_pages.py). Eine Stimme je Konto: siehe saveRating und schema.sql.
    (rows || []).forEach((r) => {
      const s = siteFor(r.site_key, r.lat, r.lon); if (!s) return;
      const st = s.st || { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0, last: null };
      st.ja += r.n_ja | 0; st.rangieren += r.n_rangieren | 0; st.eng += r.n_eng | 0; st.nein += r.n_nein | 0; st.ungeeignet += r.n_ungeeignet | 0;
      if (!st.last || (r.last_at && r.last_at > st.last)) st.last = r.last_at || null;
      if (r.neu) { const n = s.stNeu || (s.stNeu = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 }); Object.keys(n).forEach((k) => { n[k] += r.neu[k]; }); }
      s.st = st; s.statKeys = (s.statKeys || []).concat(r.site_key); ratedSites.add(s);
    });
    refreshAll();
  }
  function applyMine(rows) {
    lastMine = rows;
    mineSites.forEach((s) => { s.mine = null; });
    mineSites = new Set();
    (rows || []).forEach((r) => {
      const s = siteFor(r.site_key, r.lat, r.lon); if (!s) return;
      if (s.mine && s.mine.key === s.key) return;  // liegen mehrere vor, gilt die unter dem aktuellen Schlüssel
      s.mine = { key: r.site_key, status: r.status, note: r.note || '', t: r.updated_at };
      mineSites.add(s);
    });
    renderAcct();
    refreshAll();
  }

  // backend: Supabase
  function initBackend() {
    if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase && window.supabase.createClient) {
      backend = 'supabase';
      sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
      sb.auth.getSession().then(({ data }) => setUser(data && data.session ? data.session.user : null));
      sb.auth.onAuthStateChange((ev, session) => setUser(session ? session.user : null));
      loadStats();
    } else {
      backend = 'demo';
      loadDemo();
    }
    renderAcct();
  }
  // Supabase liefert höchstens 1.000 Zeilen je Abfrage und kürzt längere Listen ohne Fehlermeldung. Deshalb seitenweise laden,
  // jede Seite ab dem letzten gelesenen Schlüssel. Fehlt am Ende etwas, gilt das als Fehler: Sonst sähen schwarze Stationen
  // unbewertet aus. (Gleiches Verfahren: tools/build_pages.py und supabase/functions/route-planen/handler.js)
  async function alleBewertungen(client, proSeite = 1000) {
    const alle = [];
    for (let seite = 0; seite < 100; seite++) {
      let q = client.rpc('site_stats', {}, { count: 'exact' });
      if (alle.length) q = q.gt('site_key', alle[alle.length - 1].site_key);
      const { data, error, count } = await q.order('site_key').limit(proSeite);
      if (error || !data || !Number.isInteger(count)) break;
      alle.push(...data);
      if (data.length >= count) return { data: alle, error: null };
      if (!data.length) break;
    }
    return { data: null, error: true };
  }
  async function loadStats() {
    if (backend !== 'supabase') return;
    const [{ data, error }, names] = await Promise.all([
      alleBewertungen(sb),
      AT_KEY ? sb.rpc('site_names', { p_country: 'AT' }).then((r) => r.data || [], () => []) : Promise.resolve([]),
    ]);
    if (error) { toast(L('Bewertungen konnten nicht geladen werden.', 'Ratings could not be loaded.'), 4000); return; }
    names.forEach((r) => atNames.set(r.site_key, r.site_name));
    await neuereStimmen(data, KORR, (k) => sb.rpc('site_ratings', { p_site_key: k }));
    applyStats(data);
  }
  async function loadMine() {
    if (backend !== 'supabase') return;
    if (!user) { applyMine([]); return; }
    const { data, error } = await sb.from('ratings').select('site_key,status,note,updated_at,lat,lon');
    if (!error) applyMine(data);
  }
  /** Konto der gespeicherten Sitzung. Scheitert nur das Erneuern (kein Netz), meldet Supabase „niemand“, behält die Sitzung aber. Beim Abmelden ist sie weg. */
  function gespeichertesKonto() {
    try { return store('sb-' + new URL(CFG.supabaseUrl).hostname.split('.')[0] + '-auth-token').user.id || null; } catch (e) { return null; }
  }
  let lastUserId = undefined;
  function setUser(u) {
    const id = u ? u.id : null;
    user = u;
    if (u) { loginSent = null; loginPw = false; }
    if (spende) spende.wechsel(id || gespeichertesKonto());
    renderAcct();
    if (id === lastUserId) return;
    lastUserId = id;
    loadMine();
    if (detail) { notesCache.delete(detail.key); renderDetail(); loadNotes(detail); }
  }
  // Anmeldung per E-Mail: Website → Mail mit Link und Code; App → Mail nur mit Code
  // (der Link würde über die Weiterleitung des Mailversands im Browser landen statt in der App).
  // Die Mailvorlage in Supabase erkennt die App an der Rücksprung-Adresse …/?app=1 ({{ .RedirectTo }}).
  const LOGIN_IN_APP = /[?&]app=1/.test(location.search) || /GespannLaderApp\//.test(navigator.userAgent) || document.referrer.startsWith('android-app://');
  const LOGIN_REDIRECT = LOGIN_IN_APP ? location.origin + '/?app=1' : location.origin + BASE;  // ohne en/: In Supabase ist nur die Startseite als Rücksprungadresse eingetragen
  let loginSent = null, loginBusy = false, loginPw = false;
  // Anmeldung mit Passwort: nur für das Prüfkonto von Google Play (dessen Prüfer bekommen keine Code-Mail).
  // Normale Nutzer melden sich weiter per Code an; Konten mit Passwort legt nur der Betreiber in Supabase an.
  async function pwLogin(email, pw) {
    email = (email || '').trim();
    if (!email || !pw || loginBusy) return;
    loginBusy = true;
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    loginBusy = false;
    if (error) { toast(L('Anmeldung fehlgeschlagen: E-Mail oder Passwort passt nicht.', 'Sign-in failed: wrong email or password.'), 5000); return; }
    loginPw = false;
    toast(L('Angemeldet', 'Signed in'));
  }
  async function sendLogin(email) {
    email = (email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast(L('Bitte eine gültige E-Mail-Adresse eingeben.', 'Please enter a valid email address.')); return; }
    if (loginBusy) return;
    loginBusy = true;
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: LOGIN_REDIRECT } });
    loginBusy = false;
    if (error) {
      const m = /(\d+)\s*second/i.exec(error.message || '');
      toast(m ? L('Bitte warte noch ' + m[1] + ' Sekunden, dann kannst du eine neue Mail anfordern.', 'Please wait ' + m[1] + ' seconds before requesting a new email.')
        : L('Anmelde-Mail konnte nicht verschickt werden: ', 'Sign-in email could not be sent: ') + error.message, 6000);
      return;
    }
    const again = !!(loginSent && loginSent.email === email);
    loginSent = { email, at: Date.now() };
    rerenderLogin();
    if (again) toast(L('Neue Mail ist unterwegs – ab jetzt gilt nur noch deren Code.', 'A new email is on its way – from now on only its code is valid.'), 5000);
  }
  // „Erneut senden“ erst nach einer Minute freigeben (Supabase lässt pro Adresse nur eine Mail je Minute zu)
  const RESEND_WAIT = 60000;
  function updateResend() {
    document.querySelectorAll('[data-resend]').forEach((b) => {
      const left = loginSent ? Math.ceil((loginSent.at + RESEND_WAIT - Date.now()) / 1000) : 0;
      b.disabled = left > 0;
      b.textContent = left > 0 ? L('Erneut senden (in ', 'Send again (in ') + left + ' s)' : L('Erneut senden', 'Send again');
    });
  }
  setInterval(updateResend, 1000);
  // Alternativ zum Link: Code aus der Mail eintippen (hilft, wenn Werbeblocker die Link-Weiterleitung des Mailversands sperren
  // oder die Mail auf einem anderen Gerät gelesen wird)
  async function verifyLogin(code) {
    code = (code || '').replace(/\D/g, '');
    if (!loginSent) return;
    if (!/^\d{6,10}$/.test(code)) { toast(L('Bitte den Code aus der E-Mail eingeben (nur Ziffern).', 'Please enter the code from the email (digits only).')); return; }
    if (loginBusy) return;
    loginBusy = true;
    const { error } = await sb.auth.verifyOtp({ email: loginSent.email, token: code, type: 'email' });
    loginBusy = false;
    if (error) { toast(L('Der Code passt nicht oder ist abgelaufen. Nimm den Code aus der neuesten Mail – oder fordere eine neue an.', 'The code is wrong or has expired. Use the code from the most recent email – or request a new one.'), 7000); return; }
    toast(L('Angemeldet', 'Signed in'));
  }
  // „Einfügen“-Knopf: In der App liest die App die Zwischenablage (window.glReadClipboard, ab App-Version mit Code-Anmeldung).
  // Im Browser nur, wo er das Lesen erlaubt (fragt dann selbst nach). Sonst: lange ins Feld tippen → Einfügen.
  function canPaste() {
    if (typeof window.glReadClipboard === 'function') return true;
    return !LOGIN_IN_APP && !!(navigator.clipboard && navigator.clipboard.readText) && /Android/i.test(navigator.userAgent);
  }
  async function readClipboard() {
    try {
      if (typeof window.glReadClipboard === 'function') return await window.glReadClipboard();
      return await navigator.clipboard.readText();
    } catch (e) { return ''; }
  }
  function loginHtml(p, intro) {
    if (loginSent) {
      return '<div class="sent"><b>' + L('Mail verschickt an ', 'Email sent to ') + esc(loginSent.email) + '.</b><br>' +
        (LOGIN_IN_APP
          ? L('Gib hier den Anmeldecode aus der Mail ein' + (canPaste() ? ' – oder kopiere ihn und tippe auf „Einfügen“' : '') + ':', 'Enter the sign-in code from the email here' + (canPaste() ? ' – or copy it and tap “Paste”' : '') + ':')
          : L('Tippe auf den Link in der Mail – oder gib hier den Code aus der Mail ein:', 'Tap the link in the email – or enter the code from the email here:')) +
        '<div class="login"><input id="' + p + 'code" class="otp" inputmode="numeric" pattern="[0-9 ]*" autocomplete="one-time-code" enterkeyhint="go" maxlength="14" aria-label="' + L('Anmeldecode', 'Sign-in code') + '" placeholder="' + L('Code', 'Code') + '">' +
        (canPaste() ? '<button class="btn ghost" id="' + p + 'paste">' + L('Einfügen', 'Paste') + '</button>' : '') +
        '<button class="btn" id="' + p + 'verify">' + L('Anmelden', 'Sign in') + '</button></div>' +
        '<div class="loginhint">' + L('Die Mail kann <b>ein paar Minuten</b> brauchen. Bitte nicht mehrfach anfordern: Mit jeder neuen Mail wird der Code der vorherigen ungültig – es gilt immer nur der Code aus der <b>neuesten</b> Mail.', 'The email can take <b>a few minutes</b>. Please don’t request it several times: each new email makes the previous code invalid – only the code from the <b>most recent</b> email works.') + '</div>' +
        '<div style="margin-top:8px">' + L('Nichts angekommen? Schau bitte auch im <b>Spam- oder Werbung-Ordner</b> nach. Falls sie dort liegt, markiere sie als „kein Spam“, dann kommen die nächsten Mails sicher an.', 'Nothing arrived? Please also check your <b>spam or promotions folder</b>. If it’s there, mark it as “not spam” so future emails arrive reliably.') +
        '</div><div class="act"><button class="btn ghost" data-resend id="' + p + 'resend">' + L('Erneut senden', 'Send again') + '</button><button class="btn link" id="' + p + 'other">' + L('Andere Adresse', 'Different address') + '</button></div></div>';
    }
    if (loginPw) {
      return '<div class="note" style="margin-top:0">' + L('Anmeldung mit Passwort – nur für das Prüfkonto (App-Prüfung). Alle anderen melden sich per E-Mail-Code an.', 'Sign-in with password – only for the review account (app review). Everyone else signs in with an email code.') + '</div>' +
        '<div class="login" style="flex-wrap:wrap"><input id="' + p + 'pwemail" type="email" autocomplete="username" placeholder="' + L('E-Mail-Adresse', 'Email address') + '">' +
        '<input id="' + p + 'pw" type="password" autocomplete="current-password" placeholder="' + L('Passwort', 'Password') + '">' +
        '<button class="btn" id="' + p + 'pwgo">' + L('Anmelden', 'Sign in') + '</button></div>' +
        '<div class="act"><button class="btn link" id="' + p + 'pwback">' + L('Zurück zur Anmeldung per Code', 'Back to sign-in with code') + '</button></div>';
    }
    return (intro ? '<div class="note" style="margin-top:0">' + intro + '</div>' : '') +
      '<div class="login"><input id="' + p + 'email" type="email" autocomplete="email" placeholder="' + L('E-Mail-Adresse', 'Email address') + '"><button class="btn" id="' + p + 'send">' + L('Anmelde-Mail senden', 'Send sign-in email') + '</button></div>' +
      '<div class="note">' + L('Die Anmelde-Mail landet manchmal im Spam-Ordner – schau dort nach, falls sie nicht im Posteingang ist.', 'The sign-in email sometimes ends up in the spam folder – check there if it’s not in your inbox.') + '</div>' +
      '<div class="act"><button class="btn link" id="' + p + 'pwmode">' + L('Anmeldung für Prüfer', 'Reviewer sign-in') + '</button></div>';
  }
  function bindLogin(p) {
    const el = (id) => document.getElementById(p + id);
    const on = (id, fn) => { if (el(id)) el(id).addEventListener('click', fn); };
    on('send', () => sendLogin(el('email').value));
    on('resend', () => sendLogin(loginSent && loginSent.email));
    on('verify', () => verifyLogin(el('code').value));
    if (el('code')) {
      el('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); verifyLogin(el('code').value); } });
      // Eingefügt oder vom Handy vorgeschlagen (Autofill): nur die Ziffern behalten und gleich anmelden
      el('code').addEventListener('input', (e) => {
        const f = e.target, digits = f.value.replace(/\D/g, '');
        const whole = !e.inputType || e.inputType === 'insertFromPaste' || e.inputType === 'insertReplacementText';
        if (whole && /^\d{6,10}$/.test(digits)) { f.value = digits; verifyLogin(digits); }
      });
    }
    on('paste', async () => {
      const t = await readClipboard();
      const m = /(?:^|\D)(\d(?:[ -]?\d){5,9})(?!\d)/.exec(t || '');
      if (!m) { toast(L('In der Zwischenablage ist kein Code. Kopiere zuerst den Code aus der Mail.', 'There is no code on the clipboard. Copy the code from the email first.'), 4000); return; }
      const code = m[1].replace(/\D/g, '');
      el('code').value = code;
      verifyLogin(code);
    });
    on('other', () => { loginSent = null; rerenderLogin(); });
    on('pwmode', () => { loginPw = true; rerenderLogin(); });
    on('pwback', () => { loginPw = false; rerenderLogin(); });
    on('pwgo', () => pwLogin(el('pwemail').value, el('pw').value));
    if (el('pw')) el('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pwLogin(el('pwemail').value, el('pw').value); } });
    if (el('email')) el('email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendLogin(el('email').value); } });
  }
  function rerenderLogin() { renderAcct(); if (detail) renderDetail(); updateResend(); }
  async function logout() { if (sb) await sb.auth.signOut(); toast(L('Abgemeldet', 'Signed out')); }

  // backend: demo (nur dieser Browser)
  function demoStore(v) { return v === undefined ? (store('gl-demo-ratings') || {}) : store('gl-demo-ratings', v); }
  async function loadDemo() {
    const all = demoStore();
    const rows = Object.keys(all).map((k) => Object.assign({ site_key: k }, all[k]));
    const stats = rows.map((r) => ({ site_key: r.site_key, lat: r.lat, lon: r.lon, n_ja: r.status === 'ja' ? 1 : 0, n_rangieren: r.status === 'rangieren' ? 1 : 0, n_eng: r.status === 'eng' ? 1 : 0, n_nein: r.status === 'nein' ? 1 : 0, n_ungeeignet: r.status === 'ungeeignet' ? 1 : 0, last_at: r.updated_at }));
    await neuereStimmen(stats, KORR, async (k) => ({ data: [all[k]] }));
    applyStats(stats);
    applyMine(rows);
  }

  async function loadNotes(s) {
    if (backend !== 'supabase' || !s.st) return;
    const res = await Promise.all((s.statKeys || [s.key]).map((k) => sb.rpc('site_ratings', { p_site_key: k })));
    if (res.some((r) => r.error)) return;
    notesCache.set(s.key, res.flatMap((r) => r.data || []).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)));
    if (detail === s) renderDetail();
  }

  // ---------- Rückfrage bei „Durchfahrt möglich“ ----------
  // Oft ist Parken neben den Ladeplätzen gemeint, vor allem bei Tesla. Darum fragt das Speichern, wie das Gespann stand, und
  // die Antwort bestimmt die Bewertung. Der lange Text steht nur hier, überall sonst bleiben die kurzen Namen (STATUS_TXT).
  // Das Fenster entsteht hier statt in index.html, damit eine noch zwischengespeicherte Startseite dazu passt.
  // <rueckfrage>
  /** Fragen, außer die eigene Durchfahrt gilt schon. Liegt sie vor dem Stichtag einer Korrektur, zählte sie erst jetzt wieder. */
  const mussFragen = (s, status) => status === 'ja' && !(s.mine && s.mine.status === 'ja' && !(korrigiert(s) && s.mine.t < s.korr.ab));
  // </rueckfrage>
  const dmodal = document.createElement('div');
  dmodal.className = 'modal'; dmodal.id = 'dmodal';
  document.body.append(dmodal);
  const dmodalZu = () => { dmodal.classList.remove('open'); toast(L('Nicht gespeichert.', 'Not saved.')); };
  dmodal.addEventListener('click', (e) => { if (e.target === dmodal) dmodalZu(); });
  dmodal.addEventListener('keydown', (e) => { if (e.key === 'Escape') dmodalZu(); });
  function frageDurchfahrt(s) {
    const antwort = (k, de, en) => '<button type="button" data-s="' + k + '">' + dotHtml(k) + '<span>' + L(de, en) + '<small>' + STATUS_TXT[k] + '</small></span></button>';
    dmodal.innerHTML = '<div class="panel" role="dialog" aria-modal="true" aria-labelledby="dtitel" tabindex="-1">' +
      '<h3 id="dtitel">' + L('Wie stand dein Gespann beim Laden?', 'How was your car and trailer parked while charging?') + '</h3>' +
      (/tesla/i.test(s.op || '') ? '<p>' + L('An vielen Superchargern kann man neben den Ladeplätzen parken. Das ist keine Durchfahrt.', 'At many Superchargers you can park alongside the bays. That is not drive-through.') + '</p>' : '') +
      '<div class="rbtns">' +
      antwort('ja', 'Ich war mit Gespann dort: vorwärts rein, vorwärts raus, kein anderer Ladeplatz und keine Fahrgasse blockiert',
        'I was there with a trailer: in forwards, out forwards, no other bay and no driving lane blocked') +
      antwort('eng', 'Quer, neben den Säulen oder über mehrere Plätze', 'Across, alongside the chargers or over several bays') +
      antwort('rangieren', 'In der Bucht, aber mit Rangieren oder Rückwärtsfahren', 'In the bay, but with manoeuvring or reversing') +
      '<button type="button" data-s=""><span>' + L('Weiß ich nicht genau oder war nicht mit Gespann dort', 'Not sure, or I wasn’t there with a trailer') + '<small>' + L('Nicht speichern', 'Don’t save') + '</small></span></button></div></div>';
    dmodal.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      if (!b.dataset.s || detail !== s) { dmodalZu(); return; }
      dmodal.classList.remove('open');
      pending = b.dataset.s;
      renderDetail();  // zeigt die gewählte Stufe auch dann, wenn sich dadurch nichts ändert; die Notiz bleibt stehen
      saveRating(true);
    }));
    dmodal.classList.add('open');
    dmodal.firstChild.focus();
  }

  async function saveRating(beantwortet) {
    const s = detail; if (!s || saving) return;
    const note = ($('#note') ? $('#note').value : '').trim().slice(0, 300);
    if (!pending) { toast(L('Wähle zuerst eine Bewertung.', 'Choose a rating first.')); return; }
    const key = s.key, oldKey = s.mine && s.mine.key !== key ? s.mine.key : null;
    if (s.mine && s.mine.status === pending && s.mine.note === note) { toast(L('Keine Änderung.', 'No change.')); return; }
    if (!beantwortet && mussFragen(s, pending)) { frageDurchfahrt(s); return; }
    saving = true; renderDetail();
    try {
      if (backend === 'supabase') {
        if (!user) throw new Error('nicht angemeldet');
        const row = { site_key: key, country: s.cc, lat: s.lat, lon: s.lon, status: pending, note, site_name: (s.name || s.op).slice(0, 120), user_id: user.id };
        // Liegt die eigene Bewertung noch unter einem alten Schlüssel, zieht dieselbe Zeile auf den aktuellen um. So passen
        // Schlüssel und lat/lon immer zusammen (CHECK ratings_site_key_ort), und es entsteht keine zweite Bewertung.
        let moved = false;
        if (oldKey) {
          const { data, error } = await sb.from('ratings').update(row).eq('site_key', oldKey).eq('user_id', user.id).select('site_key');
          if (error) throw error;
          moved = !!(data && data.length);
        }
        if (!moved) {
          const { error } = await sb.from('ratings').upsert(row, { onConflict: 'site_key,user_id' });
          if (error) throw error;
        }
        notesCache.delete(s.key);
        await Promise.all([loadMine(), loadStats()]);
        loadNotes(s);
      } else {
        const all = demoStore(); if (oldKey) delete all[oldKey];
        all[key] = { lat: s.lat, lon: s.lon, status: pending, note, updated_at: new Date().toISOString() };
        demoStore(all); loadDemo();
      }
      toast(L('Gespeichert – danke!', 'Saved – thank you!'));
    } catch (e) {
      toast(L('Speichern fehlgeschlagen: ', 'Saving failed: ') + (e && e.message ? e.message : L('unbekannter Fehler', 'unknown error')), 5000);
    }
    saving = false; if (detail === s) renderDetail();
  }
  async function deleteRating() {
    const s = detail; if (!s || !s.mine || saving) return;
    saving = true; renderDetail();
    try {
      if (backend === 'supabase') {
        const { error } = await sb.from('ratings').delete().eq('site_key', s.mine.key);
        if (error) throw error;
        notesCache.delete(s.key);
        await Promise.all([loadMine(), loadStats()]);
        loadNotes(s);
      } else {
        const all = demoStore(); delete all[s.mine.key]; demoStore(all); loadDemo();
      }
      pending = null; toast(L('Bewertung gelöscht', 'Rating deleted'));
    } catch (e) { toast(L('Löschen fehlgeschlagen.', 'Deleting failed.')); }
    saving = false; if (detail === s) renderDetail();
  }
  async function sendReport(reason) {
    const s = detail; if (!s || backend !== 'supabase' || !user) return;
    const { error } = await sb.from('reports').insert({ site_key: s.statKeys && !s.statKeys.includes(s.key) ? s.statKeys[0] : s.key, reason: (reason || '').slice(0, 500) });
    toast(error ? L('Meldung konnte nicht gesendet werden.', 'The report could not be sent.') : L('Danke, die Meldung ist eingegangen.', 'Thanks, your report has been received.'));
  }

  // ---------- prices ----------
  function bestPrice(s) {
    if (s.at) return s.at.pmin;  // Österreich: Preis laut E-Control-Verzeichnis (Euro je kWh)
    if (s.padhoc != null) return s.padhoc;  // Niederlande: Preis laut NDW
    const p = s.price, c = [];
    if (s.afir && s.afir.tag != null) c.push(s.afir.tag); else if (p && p.adhoc) c.push(p.adhoc[0]);
    if (!p) return c.length ? c[0] : null;
    if (p.app) c.push(p.app[0]);
    if (F.adac && s.adac != null) c.push(s.adac);
    if (F.motion && s.motion != null) c.push(s.motion);
    if (F.enbwm && s.enbwm != null) c.push(s.enbwm);
    return c.length ? Math.min.apply(null, c) : null;
  }
  const priceShort = (s) => { const b = bestPrice(s); return b == null ? L('Preis ?', 'Price ?') : L('ab ', 'from ') + fmtEur(b); };


  // ---------- Österreich: live aus dem Ladestellenverzeichnis der E-Control ----------
  // Nutzungsbedingungen der E-Control-API (admin.ladestellen.at/#/api/terms-of-use):
  // nur live im Browser abfragen (keine Datei, keine Weitergabe), Werte unverändert anzeigen,
  // „Datenquelle: E-Control“ + Logo-Link + Haftungsausschluss direkt bei den Daten,
  // insgesamt höchstens 2.500 Abfragen pro Stunde. Die Daten bleiben nur im Speicher dieser Seite.
  const AT_KEY = CFG.econtrolKey || store('gl-ec-key-test') || '';
  const AT_BOX = { w: 9.53, s: 46.37, e: 17.17, n: 49.03 };
  const AT_DISCLAIMER = 'Die Dateneingaben der angegebenen Standorte und Informationen werden ausschließlich durch die Betreiber der Ladepunkte direkt und selbst vorgenommen. Diese Betreiber haben die Möglichkeit, die Informationen tagesaktuell zu halten. Für die Richtigkeit, Vollständigkeit und Aktualität der von den Betreibern selbst vorgenommenen Angaben kann keine Haftung übernommen werden. Für Schäden, die sich aus fehlerhaften Inhalten oder Handlungen ergeben, welche im Vertrauen auf die Richtigkeit des Inhaltes gemacht wurden, übernimmt die E-Control keine Haftung';
  const AT_SRC = '<div class="ecsrc"><a href="https://www.e-control.at" target="_blank" rel="noopener"><img src="' + BASE + 'icons/e-control.jpg" alt="E-Control" width="120" height="44"></a>' +
    '<div><b>Datenquelle: E-Control</b> (Ladestellenverzeichnis, live abgefragt).<br>„' + AT_DISCLAIMER + '“</div></div>';
  const WD = { MONDAY: 'Mo', TUESDAY: 'Di', WEDNESDAY: 'Mi', THURSDAY: 'Do', FRIDAY: 'Fr', SATURDAY: 'Sa', SUNDAY: 'So' };
  const atQueries = [], atById = new Map(), atNames = new Map();
  // Bewertete Stationen in Österreich sind immer sichtbar: Punkt aus unseren eigenen Daten
  // (Ort und Name aus der Bewertung). Die Stationsdaten der E-Control kommen erst beim Antippen
  // oder Hineinzoomen dazu und ersetzen dann den Platzhalter.
  function atPlaceholder(r) {
    if (!AT_KEY || typeof r.lat !== 'number' || typeof r.lon !== 'number') return null;
    const s = {
      i: sites.length, cc: 'AT', lat: r.lat, lon: r.lon, op: '', name: atNames.get(r.site_key) || L('Bewertete Station', 'Rated station'),
      addr: '', extra: '', kw: 0, n: 0, ccs: false, cha: false, mcs: false, term: false, h24: false, truck: false, rest: false, tnear: false,
      hours: '', since: '', mw: null, A: {}, price: null, adac: null, motion: null, enbwm: null, st: null, statKeys: null, mine: null,
      atPh: true, key: r.site_key, city: L('Österreich', 'Austria'),
    };
    s.search = norm(s.name);
    siteByKey.set(s.key, s);
    const c = cellOf(s.lat, s.lon);
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push(s);
    sites.push(s);
    return s;
  }
  let atBusy = false, atLog = [], atErr = false, atHinted = false, atZoomHint = false;
  // Autobahnen/Schnellstraßen in Österreich (Natural Earth, Europastraßen) für Entfernung und Autobahn-Filter
  let atMw = null;
  const atMwLoad = () => atMw || (atMw = fetch(BASE + 'data/AT/autobahn.json' + V).then((r) => r.json()).then((d) => d.linien).catch(() => []));
  function atMwDist(lines, lat, lon) {
    const kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.57;
    let best = Infinity, lab = '';
    lines.forEach(([l, c]) => {
      for (let i = 1; i < c.length; i++) {
        const ax = (c[i - 1][0] - lon) * kx, ay = (c[i - 1][1] - lat) * ky, bx = (c[i][0] - lon) * kx, by = (c[i][1] - lat) * ky;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best) { best = d; lab = l; }
      }
    });
    return best < 50 ? [Math.round(best * 10) / 10, lab] : [null, ''];
  }
  const inAT = (lat, lon) => lat >= AT_BOX.s && lat <= AT_BOX.n && lon >= AT_BOX.w && lon <= AT_BOX.e;
  function atCovered(lat, lon, cap) {
    return atQueries.some((q) => q.cap <= cap && dist(lat, lon, q.lat, q.lon) <= q.r * 0.7);
  }
  function addAtStation(st, mwLines) {
    if (!st || !st.location || st.stationStatus && st.stationStatus !== 'ACTIVE') return false;
    const id = [st.countryId, st.operatorId, st.stationId].join('*');
    const old = atById.get(id);
    if (old) { old.at.raw = st; return false; }  // Live-Status aktualisieren
    const dc = (st.points || []).filter((p) => (p.electricityType || []).includes('DC'));
    if (!dc.length) return false;
    const kw = Math.max.apply(null, dc.map((p) => p.capacityKw || 0));
    if (kw < 50) return false;
    const cons = new Set(), veh = new Set();
    dc.forEach((p) => { (p.connectorType || []).forEach((c) => cons.add(c.consumerName || c.key)); (p.vehicleType || []).forEach((v) => veh.add(v)); });
    const oh = st.openingHours || [];
    const h24 = oh.some((o) => o.fromWeekday === 'MONDAY' && o.toWeekday === 'SUNDAY' && o.fromTime === '00:00' && (o.toTime === '24:00' || o.toTime === '23:59'));
    const pr = dc.map((p) => p.priceCentKwh).filter((x) => typeof x === 'number' && x > 0);
    const s = {
      i: sites.length, cc: 'AT', lat: st.location.lat, lon: st.location.lon,
      op: st.operatorName || st.owner || st.operatorId || '', name: st.label || '',
      addr: [st.street, [st.postCode, st.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), extra: st.description || '',
      kw: Math.round(kw), n: dc.length, ccs: cons.has('COMBO2_CCS_DC'), cha: cons.has('CHADEMO_DC'), mcs: [...cons].some((c) => /MCS/i.test(c)),
      term: dc.some((p) => (p.authenticationMode || []).some((m) => /CREDIT|DEBIT|CONTACTLESS/i.test(m)) || (p.electronicPaymentProvider || []).length > 0),
      h24, truck: veh.size > 0 && !veh.has('CAR'), rest: false, tnear: false,
      hours: h24 ? '' : oh.map((o) => (WD[o.fromWeekday] || '') + '–' + (WD[o.toWeekday] || '') + ' ' + o.fromTime + '–' + o.toTime).join('; '),
      since: '', mw: null, A: {}, price: null, adac: null, motion: null, enbwm: null, st: null, statKeys: null, mine: null,
      at: { id, raw: st, pmin: pr.length ? Math.min.apply(null, pr) / 100 : null },
    };
    [s.mw, s.atE] = atMwDist(mwLines || [], s.lat, s.lon);
    s.key = keyOf('AT', s.lat, s.lon);
    const ph = siteByKey.get(s.key);
    if (ph && ph.atPh) {  // Platzhalter einer bewerteten Station durch die echten Daten ersetzen
      const keep = { i: ph.i, st: ph.st, statKeys: ph.statKeys, mine: ph.mine, lat: ph.lat, lon: ph.lon };
      Object.keys(ph).forEach((k) => delete ph[k]);
      Object.assign(ph, s, keep, { city: st.city || '', search: norm(s.op + ' ' + s.name) });
      atById.set(id, ph);
      return true;
    }
    if (siteByKey.has(s.key)) return false;
    s.city = st.city || '';
    s.search = norm(s.op + ' ' + s.name);
    siteByKey.set(s.key, s);
    const c = cellOf(s.lat, s.lon);
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push(s);
    sites.push(s);
    atById.set(id, s);
    return true;
  }
  // Lädt die bis zu 100 nächsten Schnelllader um einen Punkt (ab der eingestellten Mindestleistung).
  // Der Suchpunkt geht immer nur auf 2 Nachkommastellen (etwa 1 km) gerundet an die E-Control: Die Kartenmitte ist nach
  // „Ich bin an einem Lader“ der eigene Standort. Gerundet wird hier, damit es für alle Aufrufer gilt.
  async function atFetch(lat, lon, force) {
    lat = Math.round(lat * 100) / 100; lon = Math.round(lon * 100) / 100;
    const cap = force ? 50 : Math.max(50, F.minKw);
    if (!AT_KEY || atBusy || (!force && atCovered(lat, lon, cap))) return false;
    const now = Date.now();
    atLog = atLog.filter((t) => now - t < 600000);
    if (atLog.length >= 30) return false;  // höchstens 30 Abfragen je 10 Minuten und Browser
    atBusy = true; atLog.push(now);
    // Anonymer Zähler (Meldepflicht an die E-Control): nur Tag + Anzahl, nichts Personenbezogenes
    if (sb) sb.rpc('count_api_call', { p_kind: 'ecat_search' }).then(() => {}, () => {});
    try {
      const url = 'https://api.e-control.at/charge/1.0/search?latitude=' + lat.toFixed(2) + '&longitude=' + lon.toFixed(2) + '&capacity=' + cap;
      // Die E-Control prüft den Schlüssel gegen den Referer (Domain gespann-lader.de). Deshalb die Policy
      // hier ausdrücklich setzen – sie gilt auch dann, wenn die Seite irgendwann 'no-referrer' bekäme.
      const r = await fetch(url, { headers: { Apikey: AT_KEY }, referrerPolicy: 'strict-origin-when-cross-origin' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = await r.json();
      const mwLines = await atMwLoad();
      const maxd = list.reduce((m, x) => Math.max(m, x.distance || 0), 0);
      atQueries.push({ lat, lon, cap, r: list.length < 100 ? Math.max(maxd, 80) : maxd });
      let added = 0;
      list.forEach((st) => { if (addAtStation(st, mwLines)) added++; });
      if (added) { applyStats(lastStats); if (lastMine) applyMine(lastMine); }
      if (detail && detail.cc === 'AT') renderDetail();
      const mine = [...atById.values()];
      const shown = mine.filter(passes).length;
      console.info('[Gespann-Lader] Österreich:', list.length, 'Stationen abgefragt,', added, 'neu,', mine.length, 'gesamt,', shown, 'sichtbar');
      if (!atHinted && mine.length && shown < mine.length / 2) {
        atHinted = true;
        toast(L('Österreich: ', 'Austria: ') + (mine.length - shown) + L(' von ', ' of ') + mine.length + L(' Ladern sind durch deine Filter ausgeblendet', ' chargers are hidden by your filters') + (F.maxPrice != null ? L(' – meist durch den Preisfilter (bis ', ' – mostly by the price filter (up to ') + fmtEur(F.maxPrice) + ').' : '.'), 6000);
      }
      return true;
    } catch (e) {
      if (!atErr) { atErr = true; toast(L('Österreich: Das Ladestellenverzeichnis der E-Control ist gerade nicht erreichbar.', 'Austria: the E-Control charging point register is currently unavailable.'), 5000); }
      return false;
    } finally { atBusy = false; }
  }
  // Weitere Länder (OpenStreetMap): Stationen erst laden, wenn der Kartenausschnitt das Land erreicht,
  // Ortsverzeichnis erst, wenn jemand sucht. So bleibt der Start schnell.
  // Datenformat: nur erhöhen, wenn app.js neue Daten-Dateien braucht, die alte Browser-Kopien nicht ersetzen dürfen.
  // Bei normalen App- oder Datenänderungen NICHT erhöhen, sonst lädt jeder Besucher alle Daten (~1,5 MB) neu.
  const DATA_FORMAT = 2;
  let LAZY = [], COUNTRIES = [], lazyExtra = {}, lazyPlacesDone = false, V = '';
  const lazyState = {};
  const LAZY_ZOOM = 6;
  function lazyLoad() {
    if (!mapReady || !LAZY.length) return;
    const b = map.getBounds(), z = map.getZoom(), ctr = map.getCenter();
    LAZY.forEach((c) => {
      const [w, so, e, n] = c.bbox;
      if (b.getWest() > e || b.getEast() < w || b.getSouth() > n || b.getNorth() < so) return;
      // Auf der Übersicht (Zoom < 6) nur das Land unter der Kartenmitte laden: Der Startausschnitt berührt sonst
      // ein Dutzend Länder (zusammen rund 0,8 MB gepackt), obwohl man meist nur in einem davon unterwegs ist.
      if (z < LAZY_ZOOM && !(ctr.lng >= w && ctr.lng <= e && ctr.lat >= so && ctr.lat <= n)) return;
      loadLazy(c);
    });
  }
  const lazyPromise = {};
  function loadLazy(c) {
    if (lazyPromise[c.code]) return lazyPromise[c.code];
    lazyState[c.code] = 'laden';
    return (lazyPromise[c.code] = fetchJson(c.file + V, 60000).then((d) => {
      lazyState[c.code] = 'da';
      decodeCountry(c.code, Object.assign({}, d, { places: [] }), lazyExtra.removed || new Set());
      applyPkwOk(lazyExtra.pkwOkList); applyOpInfo(lazyExtra.opInfoList); applyKorrekturen(KORR);
      applyStats(lastStats); if (lastMine) applyMine(lastMine);
      redrawMarkers(); if (!detail && !route) renderList();
    }, () => { lazyState[c.code] = null; delete lazyPromise[c.code]; }));
  }
  // Infobereich: Datenstand und Quellen je Land. Nachgeladene Länder bringen Anzahl, Stand und Quelle
  // in countries.json mit, damit hier alle Länder stehen, auch bevor die Karte dorthin zeigt.
  function renderStand(countries) {
    const d = (x) => esc(String(x || '').split('-').reverse().join('.'));
    const lazy = (countries || []).filter((c) => c.lazy);
    const lazyCC = new Set(lazy.map((c) => c.code));
    let dn = null;
    try { dn = new Intl.DisplayNames([L('de', 'en')], { type: 'region' }); } catch (e) { /* alter Browser */ }
    const cname = (c) => (dn && dn.of(c.code)) || c.name || c.code;
    const n = sites.filter((s) => !isTruckOnly(s) && !lazyCC.has(s.cc)).length + lazy.reduce((a, c) => a + (c.n || 0), 0);
    const nLand = (countries || []).length + (AT_KEY ? 1 : 0);
    const lines = [];
    lines.push('<b>' + L('Datenstand:', 'Data as of:') + '</b> ' + L('rund ', 'about ') + (Math.round(n / 100) * 100).toLocaleString(L('de-DE', 'en-GB')) +
      L(' Pkw-Schnellladestandorte ab 50 kW in ', ' car fast-charging sites from 50 kW in ') + nLand + L(' Ländern', ' countries') + (AT_KEY ? L(' (Österreich live)', ' (Austria live)') : '') + '.');
    if (STAND.DE) lines.push('<b>' + L('Deutschland:', 'Germany:') + '</b> ' + L('Ladesäulenregister der Bundesnetzagentur, Stand ', 'charging register of the Federal Network Agency, as of ') + d(STAND.DE) +
      L('. Preise recherchiert am ', '. Prices researched on ') + esc(PSTAND) +
      (AFIR_STAND ? L(', Ad-hoc-Preise von EnBW, Tesla, EWE Go und vielen Stadtwerken direkt von den Betreibern (Mobilithek), Stand ', ', ad hoc prices from EnBW, Tesla, EWE Go and many municipal utilities directly from the operators (Mobilithek), as of ') + d(AFIR_STAND) : '') + '.');
    if (AT_KEY) lines.push('<b>' + L('Österreich:', 'Austria:') + '</b> ' + L('live aus dem Ladestellenverzeichnis der E-Control, wird beim Hineinzoomen geladen.', 'live from the E-Control charging point register, loaded when you zoom in.'));
    if (STAND.NL) lines.push('<b>' + L('Niederlande:', 'Netherlands:') + '</b> ' + L('offene Daten der NDW (CC0)', 'NDW open data (CC0)') +
      (sites.some((x) => x.cc === 'NL' && x.osm) ? L(', einzelne Tesla-Supercharger aus OpenStreetMap', ', some Tesla Superchargers from OpenStreetMap') : '') + L(', mit Ad-hoc-Preisen, Stand ', ', with ad hoc prices, as of ') + d(STAND.NL) + '.');
    lazy.filter((c) => REG[c.src]).sort((a, b) => cname(a).localeCompare(cname(b), L('de', 'en'))).forEach((c) => lines.push('<b>' + esc(cname(c)) + ':</b> ' +
      L(REG[c.src].de, REG[c.src].en) + (c.src === 'eipa' ? L(', mit Ad-hoc-Preisen, aus Złoty umgerechnet', ', with ad hoc prices converted from złoty') : c.src === 'bfe' ? L(', teils mit Ad-hoc-Preisen, aus Franken umgerechnet', ', partly with ad hoc prices converted from Swiss francs') : c.src === 'pcpr' ? L(', teils mit Ad-hoc-Preisen, aus Pfund umgerechnet', ', partly with ad hoc prices converted from pounds') : c.src === 'tii' ? L(', teils mit Ad-hoc-Preisen', ', partly with ad hoc prices') : REG[c.src].price ? L(', mit Ad-hoc-Preisen', ', with ad hoc prices') : '') + L(', ergänzt um dort fehlende Standorte aus OpenStreetMap', ', plus sites missing there from OpenStreetMap') + L(', Stand ', ', as of ') + d(c.stand) + '.'));
    const osm = lazy.filter((c) => (c.src || 'osm') === 'osm');
    if (STAND.DK) osm.unshift({ code: 'DK', name: 'Dänemark', stand: STAND.DK });
    if (osm.length) {
      const st = osm.map((c) => c.stand || '').sort().pop();
      const namen = (liste) => liste.map((c) => esc(cname(c))).sort((a, b) => a.localeCompare(b, L('de', 'en'))).join(', ');
      const nurOcm = (c) => c.ocm >= c.n; // noch kein Schnelllader in OpenStreetMap (Albanien, Montenegro, Kosovo)
      const ocm = namen(osm.filter((c) => c.ocm && !nurOcm(c))), allein = namen(osm.filter(nurOcm));
      lines.push('<b>' + L('Aus OpenStreetMap', 'From OpenStreetMap') + '</b> (© OpenStreetMap-' + L('Mitwirkende', 'contributors') + ', ODbL): ' +
        namen(osm.filter((c) => !nurOcm(c))) +
        L('. Die Einträge stammen von Freiwilligen, Preise fehlen noch. Monatlich aktualisiert, zuletzt am ', '. Entries come from volunteers, prices are still missing. Updated monthly, last on ') + d(st) + '.' +
        (ocm ? L(' Ergänzt aus ', ' Supplemented from ') + '<a href="https://openchargemap.org/" target="_blank" rel="noopener">Open Charge Map</a> (CC BY 4.0): ' + ocm + '.' : ''));
      if (allein) lines.push('<b>' + L('Aus Open Charge Map', 'From Open Charge Map') + '</b> (<a href="https://openchargemap.org/" target="_blank" rel="noopener">openchargemap.org</a>, CC BY 4.0): ' + allein +
        L('. Auch diese Einträge stammen von Freiwilligen, ohne Preise.', '. These entries also come from volunteers, without prices.'));
    }
    $('#istand').innerHTML = lines.join('<br>');
  }
  function lazyPlaces() {
    if (lazyPlacesDone) return;
    lazyPlacesDone = true;
    // Ortsverzeichnisse aller Länder (orte.json neben sites.json) erst laden, wenn jemand die Suche benutzt
    const add = (cc, list) => {
      (list || []).forEach((p) => places.push([p[0], p[1], p[2], p[3], p[4], cc]));
      places.sort((a, b) => b[4] - a[4]);
      if (q.value) renderSugg();
      if (pro) pro.orte();
    };
    COUNTRIES.filter((c) => !placesIn.has(c.code)).forEach((c) => fetchJson(c.file.replace('sites.json', 'orte.json') + V).then((d) => add(c.code, d), () => {}));
    if (AT_KEY) fetchJson('data/AT/orte.json' + V).then((d) => add('AT', d && d.orte), () => {});
  }

  function atLoad() {
    if (!AT_KEY || !mapReady) return;
    const c = map.getCenter();
    if (map.getZoom() < 7) {
      if (!atZoomHint && inAT(c.lat, c.lng) && map.getZoom() >= 5.5) { atZoomHint = true; toast(L('Österreich: Zoome etwas hinein, dann werden die Schnelllader geladen.', 'Austria: zoom in a little to load the fast chargers.'), 5000); }
      return;
    }
    if (!inAT(c.lat, c.lng)) {
      // Kartenmitte knapp außerhalb (z. B. Grenzgebiet): nächster Punkt in Österreich, falls im Ausschnitt
      const b = map.getBounds();
      const lat = Math.min(Math.max(c.lat, AT_BOX.s), AT_BOX.n), lon = Math.min(Math.max(c.lng, AT_BOX.w), AT_BOX.e);
      if (!b.contains([lon, lat])) return;
      atFetch(lat, lon);
      return;
    }
    atFetch(c.lat, c.lng);
  }
  // Fahrzeugbeschränkungen (Länge/Breite/Höhe/Gewicht) laut Betreiber, gleiche Angaben zusammengefasst
  function atLimits(dc) {
    const m = new Map();
    dc.forEach((p) => {
      const t = [['maxVehicleLength', L('Länge', 'length'), ' m'], ['maxVehicleWidth', L('Breite', 'width'), ' m'], ['maxVehicleHeight', L('Höhe', 'height'), ' m'], ['maxVehicleWeight', L('Gewicht', 'weight'), ' t']]
        .filter(([k]) => p[k] != null).map(([k, l, u]) => 'max. ' + l + ' ' + DEC(p[k]) + u).join(', ');
      if (t) m.set(t, (m.get(t) || 0) + 1);
    });
    return [...m].map(([t, n]) => t + (m.size > 1 || n < dc.length ? ' (' + n + L(' von ', ' of ') + dc.length + L(' Ladepunkten)', ' charging points)') : ''));
  }
  function atPoints(s) {
    const st = s.at.raw;
    const dc = (st.points || []).filter((p) => (p.electricityType || []).includes('DC'));
    const STAT = LANG === 'en' ? { AVAILABLE: 'available', CHARGING: 'in use', OCCUPIED: 'in use', RESERVED: 'reserved', OUT_OF_ORDER: 'out of order', INOPERATIVE: 'out of order', BLOCKED: 'blocked', PLANNED: 'planned', REMOVED: 'removed', UNKNOWN: 'unknown' } : { AVAILABLE: 'frei', CHARGING: 'belegt', OCCUPIED: 'belegt', RESERVED: 'reserviert', OUT_OF_ORDER: 'außer Betrieb', INOPERATIVE: 'außer Betrieb', BLOCKED: 'blockiert', PLANNED: 'geplant', REMOVED: 'entfernt', UNKNOWN: 'unbekannt' };
    const ct = (x) => (x == null ? '–' : DEC(x) + ' ct');
    const rows = dc.map((p) => '<tr><td>' + esc(p.evseId || '') + '<br><small>' + esc((p.connectorType || []).map((c) => c.description || c.key).join(', ')) + '</small></td>' +
      '<td>' + esc(DEC(p.capacityKw)) + ' kW</td>' +
      '<td>' + (p.freeOfCharge ? L('kostenlos', 'free') : ct(p.priceCentKwh) + '/kWh' + (p.priceCentMin ? '<br>' + ct(p.priceCentMin) + '/min' : '') + (p.startFeeCent ? '<br>Start ' + ct(p.startFeeCent) : '') +
        (p.blockingFeeCentMin ? '<br><small>' + L('Blockiergebühr ', 'Idle fee ') + ct(p.blockingFeeCentMin) + L('/min ab Min. ', '/min from minute ') + esc(String(p.blockingFeeFromMinute == null ? '?' : p.blockingFeeFromMinute)) + '</small>' : '')) + '</td>' +
      '<td>' + esc(STAT[p.status] || p.status || '–') + '</td></tr>').join('');
    const lim = atLimits(dc);
    const free = dc.filter((p) => p.status === 'AVAILABLE').length;
    return '<div class="sec price"><h4>' + L('Ladepunkte und Preise', 'Charging points and prices') + ' <span class="pbest">' + free + L(' von ', ' of ') + dc.length + L(' frei', ' available') + '</span></h4>' +
      '<table class="attab"><tr><th>' + L('Ladepunkt', 'Charging point') + '</th><th>' + L('Leistung', 'Power') + '</th><th>' + L('Preis', 'Price') + '</th><th>Status</th></tr>' + rows + '</table>' +
      (lim.length ? '<div class="note"><b>' + L('Fahrzeugbeschränkung laut Betreiber:', 'Vehicle restrictions according to the operator:') + '</b> ' + esc(lim.join(' · ')) + '</div>' : '') +
      (st.priceUrl ? '<div class="note"><a href="' + esc(st.priceUrl) + '" target="_blank" rel="noopener">' + L('Preise beim Betreiber', 'Prices on the operator’s website') + '</a></div>' : '') +
      '<div class="note">' + L('Status und Preise kommen live aus dem Verzeichnis. Verbindlich ist der Preis, der vor dem Start an der Säule oder in der App angezeigt wird.', 'Status and prices come live from the register. The binding price is the one shown at the charger or in the app before you start.') + '</div></div>';
  }

  // ---------- filtering ----------
  function passes(s) {
    if (s.atPh) return !hidden().has(effStatus(s) || 'open') && !route;  // bewertet, Daten folgen beim Antippen
    if (isTruckOnly(s) && F.hideTruck) return false;
    if (s.kw < F.minKw) return false;
    if (F.mw && !(s.mw != null && s.mw <= 3)) return false;
    if (F.term && !s.term) return false;
    if (F.rest && !s.rest) return false;
    if (F.op && !s.search.includes(norm(F.op))) return false;
    if (F.maxPrice != null) {
      const bp = bestPrice(s);
      if (bp == null) { if (F.hideUnknown) return false; } else if (bp > F.maxPrice + 1e-9 && !isGood(s)) return false;  // Durchfahrt geht vor Preis: grüne (mit „Ich rangiere sicher“ auch türkise) Stationen bleiben sichtbar
    }
    if (hidden().has(effStatus(s) || 'open')) return false;
    if (route && s.A[route.a] === undefined) return false;
    return true;
  }
  const filterActive = () => Object.keys(DEFAULTS).some((k) => F[k] !== DEFAULTS[k]);
  const colorKey = (s) => (isTruckOnly(s) ? 'truck' : (effStatus(s) || 'open'));
  const colorOf = (s) => COLORS[colorKey(s)];
  // Farbpunkt für Listen und Auswahl; Türkis mit ↩, damit es auch ohne Farbsehen von Grün zu unterscheiden ist
  const dotHtml = (k) => '<span class="dot' + (k === 'rangieren' ? ' rg' : '') + '" aria-hidden="true" style="background:' + COLORS[k] + '">' + (k === 'rangieren' ? '↩\uFE0E' : '') + '</span>';

  // ---------- map ----------
  const FALLBACK_STYLE = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0ee' } }] };
  async function loadStyle() {
    if (!CFG.mapStyle) return null;
    try { return await fetchJson(CFG.mapStyle, 8000); } catch (e) { return null; }
  }
  function isWide() { return window.innerWidth >= 900; }
  function sheetPx() { return $('#sheet').getBoundingClientRect().height; }
  function padding() {
    return isWide() ? { top: 70, left: 430, right: 60, bottom: 30 } : { top: 70, left: 24, right: 24, bottom: Math.round(sheetPx()) + 12 };
  }
  function viewOffset() { return isWide() ? [215, 0] : [0, -Math.round(sheetPx() / 2 - 30)]; }

  async function initMap() {
    let style = await loadStyle();
    if (!style) { hasGlyphs = false; style = FALLBACK_STYLE; toast(L('Die Hintergrundkarte konnte nicht geladen werden – die Ladestationen werden trotzdem angezeigt.', 'The background map could not be loaded – the charging stations are shown anyway.'), 5000); }
    map = new maplibregl.Map({
      container: 'map', style, center: [10.4, 51.2], zoom: 5, minZoom: 3, maxZoom: 18,
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 }, trackUserLocation: false, showAccuracyCircle: false }), 'top-right');
    // Ist der Standort gesperrt, graut MapLibre den Knopf nur aus – dann erklären wir, wo man ihn freigibt.
    const geoHelp = () => toast(LOC_HELP, 9000);
    document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.maplibregl-ctrl-geolocate'); if (b && b.disabled) geoHelp(); }, true);
    try { navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'denied' && !sessionStorage.getItem('gl-geo-hint')) { sessionStorage.setItem('gl-geo-hint', '1'); geoHelp(); } }); } catch (e) { /* ältere Browser */ }
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
    // Auf schmalen Bildschirmen zeigt MapLibre den Quellenhinweis (OpenStreetMap usw.) zuerst ausgeklappt und klappt ihn
    // erst beim ersten Verschieben der Karte ein. Seit die Legende in der App eingeklappt startet, liegt er frei und blieb
    // stehen. Daher nach einigen Sekunden selbst einklappen; über das ⓘ bleibt er jederzeit abrufbar (ODbL-Namensnennung).
    setTimeout(() => {
      const a = document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
      if (a) { a.classList.remove('maplibregl-compact-show'); a.removeAttribute('open'); }
    }, 4000);
    await new Promise((res) => { if (map.loaded()) res(); else map.once('load', res); });
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': '#1f4fa3', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 4, 10, 8], 'line-opacity': 0.45 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addSource('sites', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'sites-c', type: 'circle', source: 'sites',
      layout: { 'circle-sort-key': ['get', 'o'] },
      paint: {
        // Übersicht: unbewertete Stationen klein und hellgrau, ab Regionsebene (Zoom 8) die gewohnten blauen Punkte.
        // Bewertete Stationen sind auf jeder Zoomstufe farbig und liegen obenauf (circle-sort-key).
        'circle-color': ['interpolate', ['linear'], ['zoom'],
          6.5, ['match', ['get', 'c'], 'ja', COLORS.ja, 'rangieren', COLORS.rangieren, 'eng', COLORS.eng, 'nein', COLORS.nein, 'ungeeignet', COLORS.ungeeignet, 'truck', COLORS.truck, OVERVIEW_GREY],
          8, ['match', ['get', 'c'], 'ja', COLORS.ja, 'rangieren', COLORS.rangieren, 'eng', COLORS.eng, 'nein', COLORS.nein, 'ungeeignet', COLORS.ungeeignet, 'truck', COLORS.truck, COLORS.open]],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['==', ['get', 'r'], 1], 3.4, 1.4], 7, ['case', ['==', ['get', 'r'], 1], 5, 2.3], 10, ['case', ['==', ['get', 'r'], 1], 8, 6], 14, ['case', ['==', ['get', 'r'], 1], 11, 9]],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['==', ['get', 'r'], 1], 0.5, 0], 7, ['case', ['==', ['get', 'r'], 1], 1, 0], 9, 1.5],
      },
    });
    // Türkis (rangieren) trägt ab Zoom 10 ein weißes ↩ im Punkt – unterscheidbar von Grün auch ohne Farbsehen.
    // Als gezeichnetes Bild statt Schriftzeichen, damit es nicht von den Schriften des Kartenstils abhängt.
    try {
      const px = 2, cv = document.createElement('canvas'); cv.width = cv.height = 14 * px;
      const g = cv.getContext('2d'); g.scale(px, px);
      g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineWidth = 1.9; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(5.5, 3.5); g.lineTo(8.5, 3.5); g.arc(8.5, 6.5, 3, -Math.PI / 2, Math.PI / 2); g.lineTo(4.5, 9.5); g.stroke();
      g.beginPath(); g.moveTo(1.8, 9.5); g.lineTo(5.2, 6.7); g.lineTo(5.2, 12.3); g.closePath(); g.fill();
      map.addImage('rg-arrow', g.getImageData(0, 0, cv.width, cv.height), { pixelRatio: px });
      map.addLayer({
        id: 'sites-rg', type: 'symbol', source: 'sites', minzoom: 10, filter: ['==', ['get', 'c'], 'rangieren'],
        layout: { 'icon-image': 'rg-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.85, 14, 1.15], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      });
    } catch (e) { /* ohne Symbol geht es auch */ }
    map.addSource('sel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'sel-ring', type: 'circle', source: 'sel', paint: { 'circle-radius': 15, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#1d2329', 'circle-stroke-width': 2.5 } });
    if (hasGlyphs) {
      map.addLayer({
        id: 'sites-l', type: 'symbol', source: 'sites', minzoom: 12,
        layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'left', 'text-offset': [1.1, 0], 'text-optional': true, 'text-max-width': 14 },
        paint: { 'text-color': '#1d2329', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      });
    }
    map.on('click', (e) => {
      const p = e.point;
      const fs = map.queryRenderedFeatures([[p.x - 14, p.y - 14], [p.x + 14, p.y + 14]], { layers: ['sites-c'] });
      if (!fs.length) return;
      let best = fs[0], bd = Infinity;
      fs.forEach((f) => { const q = map.project(f.geometry.coordinates); const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = f; } });
      openDetail(sites[best.properties.i], false);
    });
    map.on('mousemove', 'sites-c', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'sites-c', () => { map.getCanvas().style.cursor = ''; });
    map.on('moveend', debounce(() => { if (!detail && !route) renderList(); }, 120));
    map.on('moveend', debounce(atLoad, 600));
    map.once('idle', atLoad);  // Startansicht liegt evtl. schon in Österreich
    map.on('moveend', debounce(lazyLoad, 400));
    map.once('idle', lazyLoad);
    mapReady = true;
    fitBox([[5.9, 47.3], [15.0, 55.0]], false);
  }
  function fitBox(box, animate) {
    if (!map) return;
    map.fitBounds(box, { padding: padding(), duration: animate === false ? 0 : 700, maxZoom: 13 });
  }
  function fitTo(points) {
    if (!points.length) return;
    let w = 180, s = 90, e = -180, n = -90;
    points.forEach(([lat, lon]) => { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); });
    fitBox([[w, s], [e, n]]);
  }
  function focusSite(s, zoom) {
    map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), zoom || 14), offset: viewOffset(), duration: 650 });
  }
  function redrawMarkers() {
    $('#fbadge').style.display = filterActive() ? 'block' : 'none';
    if (!mapReady) return;
    const vis = sites.filter(passes);
    if (detail && !vis.includes(detail)) vis.push(detail);
    map.getSource('sites').setData({
      type: 'FeatureCollection',
      features: vis.map((s) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: { i: s.i, c: colorKey(s), r: effStatus(s) ? 1 : 0, o: (isGood(s) ? DRAW_ORDER.ja : DRAW_ORDER[colorKey(s)]) || 0, n: s.name || s.op },
      })),
    });
    map.getSource('sel').setData({ type: 'FeatureCollection', features: detail ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [detail.lon, detail.lat] }, properties: {} }] : [] });
  }
  function refreshAll() {
    redrawMarkers();
    if (detail) renderDetail(); else renderList();
    if (pro) pro.bewertungen();  // Kartenmarker und Offline-Liste der Routenplanung
  }

  // ---------- sheet ----------
  const sheet = $('#sheet');
  function setSheet(sz) { sheet.classList.remove('small', 'big'); if (sz !== 'mid') sheet.classList.add(sz); }
  function sheetSize() { return sheet.classList.contains('small') ? 'small' : sheet.classList.contains('big') ? 'big' : 'mid'; }
  // Ziehen am Griff oder an der Kopfzeile (Handy): folgt dem Finger und rastet bei klein / mittel / groß ein.
  // Pointer-Events mit touch-action:none, damit Android den Wisch nicht als Scrollen übernimmt und abbricht.
  let drag = null, dragJustEnded = false;
  const mobileSheet = () => window.matchMedia('(max-width: 899px)').matches;
  const snapHeights = () => { const vh = window.innerHeight; return { small: 118, mid: 0.42 * vh, big: 0.86 * vh }; };
  function dragStart(e) {
    if (!mobileSheet() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest('a, input, button:not(#grab)')) return;
    drag = { id: e.pointerId, y0: e.clientY, h0: sheet.getBoundingClientRect().height, from: sheetSize(), moved: false, el: e.currentTarget };
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.abs(dy) < 6) return;
      drag.moved = true;
      sheet.style.transition = 'none';
      try { drag.el.setPointerCapture(drag.id); } catch (err) { /* egal */ }
    }
    const s = snapHeights();
    sheet.style.height = Math.max(s.small, Math.min(s.big, drag.h0 - dy)) + 'px';
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.moved) return;
    dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 80);
    const s = snapHeights(), h = sheet.getBoundingClientRect().height, dy = e.clientY - d.y0;
    const order = ['small', 'mid', 'big'];
    let to = order.reduce((a, b) => (Math.abs(s[b] - h) < Math.abs(s[a] - h) ? b : a));
    if (to === d.from && Math.abs(dy) > 40) to = order[Math.max(0, Math.min(2, order.indexOf(d.from) + (dy < 0 ? 1 : -1)))];
    sheet.style.transition = ''; sheet.style.height = '';
    setSheet(to);
  }
  ['#grab', '#sheethead'].forEach((sel) => {
    const el = $(sel);
    el.addEventListener('pointerdown', dragStart);
    el.addEventListener('pointermove', dragMove);
    el.addEventListener('pointerup', dragEnd);
    el.addEventListener('pointercancel', dragEnd);
  });
  $('#grab').addEventListener('click', () => {
    if (dragJustEnded) return;
    const s = sheetSize(); setSheet(s === 'mid' ? 'big' : s === 'big' ? 'small' : 'mid');
  });

  const srcLink = (x) => x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.quelle || L('Quelle', 'Source')) + '</a>' : esc(x.quelle || '');
  // Link zur App-Seite nicht in der App selbst (dort geht es um Download und den Test bei Google Play)
  const legalHtml = '<div class="legal">' + L('<a href="/autobahn/">Autobahnen</a> · <a href="/betreiber/">Betreiber</a> · <a href="/ratgeber/">Ratgeber</a> · <a href="/faq/">FAQ</a> · ' + (LOGIN_IN_APP ? '' : '<a href="/app/">App</a> · ') + '<a href="/neu/">Was ist neu?</a> · <a href="impressum.html">Impressum</a> · <a href="datenschutz.html">Datenschutz</a>', '<a href="/en/motorway/">Motorways</a> · <a href="/en/operator/">Operators</a> · <a href="/en/guide/">Guide</a> · <a href="/en/faq/">FAQ</a> · ' + (LOGIN_IN_APP ? '' : '<a href="/en/app/">App</a> · ') + '<a href="/neu/">What&rsquo;s new (German)</a> · <a href="/impressum.html">Legal notice</a> · <a href="/datenschutz.html">Privacy</a>') + '<div class="nofuss"><i>♥</i> ' + L('Kein Tracking, keine Werbung, kein Cookie-Banner', 'No tracking, no ads, no cookie banner') + ' <i>♥</i></div></div>';
  function rowHtml(s, extra) {
    const st = statusOf(s);
    const sub = [];
    if (!route && s.mw != null && s.mw <= 3) sub.push(fmtKm(s.mw) + L(' zur Autobahn', ' to motorway'));
    if (st) { const n = korrAktiv(s) ? 0 : nRatings(stimmen(s)); sub.push(statusText(s) + (n > 1 ? ' (' + n + L(' Bewertungen)', ' ratings)') : '')); if (einzeln(s)) sub.push(EINZELN_TXT); }
    else if (opTrailer(s)) sub.push(L('Durchfahrt laut Betreiber', 'Drive-through according to operator'));
    else if (truckPkw(s)) sub.push(L('Lange Stellplätze, wahrscheinlich ohne Abkoppeln – rangieren nötig', 'Long bays, probably no unhitching – manoeuvring needed'));
    if (s.truck) sub.push(s.pkwOk ? L('Lkw-Ladepark, auch für Pkw mit Anhänger', 'Truck charging park, also for cars with trailers') : L('Lkw-Ladepark', 'Truck charging park'));
    if (s.term) sub.push(L('Kartenterminal', 'Card terminal'));
    if (s.rest) sub.push(L('Autohof/Rastanlage', 'Truck stop / service area'));
    return '<button class="row" data-i="' + s.i + '">' +
      dotHtml(colorKey(s)) +
      '<span style="min-width:0"><div class="t">' + esc(s.name || s.op) + '</div>' +
      '<div class="m">' + esc((s.name ? s.op + ' · ' : '') + s.city) + '</div>' +
      (sub.length || extra ? '<div class="m">' + (extra ? extra + (sub.length ? ' · ' : '') : '') + esc(sub.join(' · ')) + '</div>' : '') +
      '</span><span class="kw">' + (s.atPh ? '<b>AT</b>' : '<b>' + s.kw + ' kW</b>' + esc(priceShort(s))) + '</span></button>';
  }
  function bindRows() {
    $('#body').querySelectorAll('.row').forEach((b) => b.addEventListener('click', () => openDetail(sites[+b.dataset.i], true)));
  }
  let nearPick = null;  // Auswahl „Welcher Lader?“ nach „Ich bin an einem Lader“
  function renderList() {
    if (nearPick) return renderNearPick();
    if (route) return renderRoute();
    if (spende && spende.zeige()) return;
    if (pro && pro.zeige()) return;
    const head = $('#sheethead'), body = $('#body');
    if (!mapReady) { head.innerHTML = '<h2>' + L('Schnelllader', 'Fast chargers') + '</h2>'; body.innerHTML = '<div class="empty">' + L('Karte wird geladen …', 'Loading map …') + '</div>'; return; }
    const z = map.getZoom(), b = map.getBounds(), c = map.getCenter();
    const inView = sites.filter((s) => passes(s) && b.contains([s.lon, s.lat]));
    head.innerHTML = '<h2>' + L('Schnelllader', 'Fast chargers') + '</h2><span class="sub">' + inView.length.toLocaleString(L('de-DE', 'en-GB')) + L(' im Ausschnitt', ' in view') + (backend === 'demo' ? ' · Demo' : '') + '</span>';
    if (z < 8 && inView.length > 150) {
      body.innerHTML = hereBtn + '<div class="empty">' + L('Suche oben einen <b>Ort</b> oder eine <b>Autobahn</b> (z. B. „A9“), nutze die Standort-Taste oder zoome in die Karte.<br><br>' +
        'Tippe einen Standort an, prüfe ihn per Luftbild und bewerte ihn: <b>Durchfahrt</b>, <b>nur wenn wenig los</b>, <b>abkoppeln</b> oder <b>ungeeignet</b>. ' +
        'Bisher bewertet: <b>' + ratedSites.size.toLocaleString('de-DE') + '</b> Standort' + (ratedSites.size === 1 ? '' : 'e') + (mineSites.size ? ', davon <b>' + mineSites.size + '</b> von dir' : '') + '.',
        'Search above for a <b>place</b> or a <b>German motorway</b> (e.g. “A9”), use the location button or zoom into the map.<br><br>' +
        'Tap a site, check it on the aerial view and rate it: <b>drive-through</b>, <b>only when quiet</b>, <b>unhitch</b> or <b>unsuitable</b>. ' +
        'Rated so far: <b>' + ratedSites.size.toLocaleString('en-GB') + '</b> site' + (ratedSites.size === 1 ? '' : 's') + (mineSites.size ? ', <b>' + mineSites.size + '</b> of them by you' : '') + '.') + '</div>' + legalHtml;
      return;
    }
    inView.forEach((s) => { s._d = dist(c.lat, c.lng, s.lat, s.lon); });
    inView.sort((a, b2) => a._d - b2._d);
    const shown = inView.slice(0, 120);
    body.innerHTML = hereBtn + (shown.length ? shown.map((s) => rowHtml(s)).join('') +
      (inView.length > shown.length ? '<div class="empty">' + L('Die ' + shown.length + ' nächsten zur Kartenmitte. Zoome hinein für mehr.', 'The ' + shown.length + ' closest to the map centre. Zoom in for more.') + '</div>' : '')
      : '<div class="empty">' + L('Keine Schnelllader mit diesen Filtern im Ausschnitt.', 'No fast chargers with these filters in view.') + '</div>') + legalHtml;
    bindRows();
  }
  // ---------- Schnell-Bewerten vor Ort ----------
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#here')) iAmHere(); });
  function renderNearPick() {
    $('#sheethead').innerHTML = '<button class="backbtn" id="back">‹ ' + L('Liste', 'List') + '</button><h2>' + L('Welcher Lader?', 'Which charger?') + '</h2>';
    $('#back').addEventListener('click', () => { nearPick = null; renderList(); });
    $('#body').innerHTML = nearPick.map(([x, d]) => rowHtml(x, d == null ? '' : Math.round(d * 1000) + L(' m entfernt', ' m away'))).join('');
    $('#body').querySelectorAll('.row').forEach((b) => b.addEventListener('click', () => openForRating(sites[+b.dataset.i])));
  }
  function openForRating(s) {
    nearPick = null;
    openDetail(s, true);
    setSheet('big');
    setTimeout(() => { const f = $('.rbtns') || $('#body .login'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 150);
  }
  const IS_APP = /[?&]app=1/.test(location.search) || document.referrer.startsWith('android-app://');
  const LOC_HELP = IS_APP
    ? L('Der Standort ist gesperrt. Die App nutzt dafür Chrome: Gib ihn frei unter Chrome → Einstellungen → Website-Einstellungen → Standort (gespann-lader.de erlauben) und prüfe, ob Chrome in den Android-Einstellungen den Standort nutzen darf.', 'Location is blocked. The app uses Chrome for this: allow it under Chrome → Settings → Site settings → Location (allow gespann-lader.de) and check that Chrome may use your location in the Android settings.')
    : L('Der Standort ist für diese Seite gesperrt. Gib ihn in den Website-Einstellungen deines Browsers frei (meist über das Schloss-Symbol neben der Adresse).', 'Location is blocked for this site. Allow it in your browser’s site settings (usually via the padlock icon next to the address).');
  function iAmHere() {
    if (!navigator.geolocation) { toast(L('Der Standort ist auf diesem Gerät nicht verfügbar. Tippe den Lader einfach auf der Karte an.', 'Location is not available on this device. Just tap the charger on the map.')); return; }
    toast(L('Standort wird bestimmt …', 'Finding your location …'), 22000);
    getPos(async (p) => {
      // Der Standort bleibt auf dem Gerät: Er wird nur hier verwendet, nicht gespeichert und nicht übertragen.
      // (In Österreich geht er auf etwa 1 km gerundet als Suchpunkt an das Ladestellenverzeichnis der E-Control.)
      const la = p.coords.latitude, lo = p.coords.longitude;
      if (inAT(la, lo)) await atFetch(la, lo);
      const r = Math.min(1, Math.max(0.3, (p.coords.accuracy || 0) / 1000 + 0.15));
      const near = sites.filter((x) => !isTruckOnly(x)).map((x) => [x, dist(la, lo, x.lat, x.lon)])
        .filter((x) => x[1] <= r).sort((a, b) => a[1] - b[1]).slice(0, 8);
      if (mapReady) map.easeTo({ center: [lo, la], zoom: Math.max(map.getZoom(), 15) });
      if (!near.length) { toast(L('Im Umkreis von ' + Math.round(r * 1000) + ' m ist kein Schnelllader bekannt.', 'No known fast charger within ' + Math.round(r * 1000) + ' m.')); return; }
      toast(near.length === 1 ? L('Gefunden: ', 'Found: ') + (near[0][0].name || near[0][0].op) : near.length + L(' Lader in der Nähe – welcher ist es?', ' chargers nearby – which one is it?'), 3000);
      if (near.length === 1) { openForRating(near[0][0]); return; }
      detail = null; nearPick = near; if (sheetSize() === 'small') setSheet('mid');
      renderNearPick();
    }, (err) => {
      toast(err.code === 1 ? LOC_HELP + L(' Oder tippe den Lader einfach auf der Karte an.', ' Or just tap the charger on the map.') : L('Der Standort ließ sich gerade nicht bestimmen. Ist die Standortermittlung (GPS) am Gerät eingeschaltet? Versuch es gleich noch einmal.', 'Your location could not be determined right now. Is location (GPS) switched on? Please try again in a moment.'), 7000);
    });
  }
  // Erst kurz genau (GPS) versuchen, dann ungefähr (WLAN/Mobilfunk) – GPS braucht drinnen oft zu lange.
  // Wichtig für die Android-App, die den Standort selbst holt statt über Chrome.
  function getPos(ok, fail) {
    navigator.geolocation.getCurrentPosition(ok, (e1) => {
      if (e1.code === 1) { fail(e1); return; }
      navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
    }, { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 });
  }
  function dirLabel(a, dir) {
    const o = axes[a] || 'ns';
    if (o === 'ns') return dir > 0 ? L('Süd → Nord', 'South → North') : L('Nord → Süd', 'North → South');
    return dir > 0 ? L('West → Ost', 'West → East') : L('Ost → West', 'East → West');
  }
  function renderRoute() {
    const head = $('#sheethead'), body = $('#body');
    const list = sites.filter(passes).sort((a, b) => (a.A[route.a] - b.A[route.a]) * route.dir);
    head.innerHTML = '<h2><span class="shield">' + esc(route.a) + '</span></h2><span class="sub">' + list.length + L(' Schnelllader ≤ 3 km · ', ' fast chargers ≤ 3 km · ') + dirLabel(route.a, route.dir) + '</span>';
    $('#rcdir').textContent = dirLabel(route.a, route.dir);
    if (!list.length) { body.innerHTML = '<div class="empty">' + L('Keine Schnelllader mit diesen Filtern entlang der ', 'No fast chargers with these filters along the ') + esc(route.a) + '.</div>' + legalHtml; return; }
    let prev = null;
    body.innerHTML = list.map((s) => {
      const gk = prev == null ? 0 : Math.round(Math.abs(s.A[route.a] - prev));
      prev = s.A[route.a];
      const off = s.mw != null ? fmtKm(s.mw) + L(' von der Autobahn', ' off the motorway') : '';
      return rowHtml(s, esc([gk >= 1 ? '+' + gk + ' km' : '', off].filter(Boolean).join(' · ')));
    }).join('') + '<div class="empty">' + L('Abstände ungefähr, entlang der Autobahnachse gemessen.', 'Distances are approximate, measured along the motorway.') + '</div>' + legalHtml;
    bindRows();
  }
  function startRoute(a) {
    if (pro) pro.zu();
    if (spende) spende.schliesse();
    route = { a, dir: store('gl-dir-' + a) || 1 };
    detail = null;
    if (mapReady) {
      map.getSource('route').setData({ type: 'FeatureCollection', features: MW.filter(([as]) => as.includes(a)).map(([, l]) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l }, properties: {} })) });
    }
    $('#rcname').textContent = a;
    $('#routechip').style.display = 'flex'; document.body.classList.add('route');
    if (sheetSize() === 'small') setSheet('mid');
    redrawMarkers(); renderList();
    setHash(a);
    fitTo(sites.filter((s) => s.A[a] !== undefined).map((s) => [s.lat, s.lon]));
  }
  function endRoute() {
    route = null;
    if (mapReady) map.getSource('route').setData({ type: 'FeatureCollection', features: [] });
    $('#routechip').style.display = 'none'; document.body.classList.remove('route');
    redrawMarkers(); renderList();
    setHash('');
  }
  $('#rcx').addEventListener('click', endRoute);
  $('#rcflip').addEventListener('click', () => { route.dir *= -1; store('gl-dir-' + route.a, route.dir); if (!detail) renderList(); });

  // ---------- detail ----------
  function openDetail(s, fly) {
    nearPick = null;
    detail = s; pending = s.mine ? s.mine.status : null;
    if (sheetSize() === 'small') setSheet('mid');
    redrawMarkers();
    renderDetail();
    loadNotes(s);
    setHash('s=' + s.key);
    if (fly) focusSite(s, 15);
  }
  function closeDetail() { detail = null; pending = null; redrawMarkers(); renderList(); setHash(route ? route.a : ''); }

  // ---------- teilbare Links: #A9 oder #s=DE-51.5000_11.9000 ----------
  function setHash(h) {
    try {
      if (/access_token|error_description/.test(location.hash)) return;  // Anmelde-Link noch nicht verarbeitet
      history.replaceState(history.state, '', h ? '#' + h : location.pathname + location.search);  // state: siehe „Zurück-Taste“
    } catch (e) { /* egal */ }
  }
  // Station teilen (z. B. in WhatsApp-Gruppen): Link öffnet die Karte direkt bei dieser Station
  const shareUrl = (s) => 'https://gespann-lader.de/#s=' + s.key;
  // Teilen ist für Menschen: Stationsname, Bewertung (falls vorhanden) und unser Link. Weitere Ortsangaben (Koordinaten, fremde Links) verwirren
  // Navi-Apps wie OsmAnd; zum Navigieren gibt es navUrl.
  const shareName = (s) => s.name || s.op + (s.city && !s.atPh ? ', ' + s.city : '');
  const shareText = (s) => shareName(s) + (statusOf(s) ? '\n' + L('Laden mit Anhänger: ', 'Charging with a trailer: ') + statusText(s) : '');
  const shareFull = (s) => shareText(s) + '\n' + shareUrl(s);
  // Navigieren ist für Apps: genau eine Ortsangabe, Dezimalgrad mit Punkt, 5 Nachkommastellen (nie Grad/Minuten/Sekunden)
  const navPos = (s) => s.lat.toFixed(5) + ',' + s.lon.toFixed(5);
  const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function navUrl(s) {
    const pos = navPos(s), name = encodeURIComponent((s.name || s.op || '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim());
    if (IS_APP) return 'geo:' + pos + '?q=' + pos + '(' + name + ')';  // die App zeigt dazu die Auswahl „Navigieren mit“ (NavLinks.kt)
    if (IS_IOS) return 'https://maps.apple.com/?ll=' + pos + '&q=' + name;
    return 'https://www.google.com/maps/dir/?api=1&destination=' + pos;
  }
  function applyHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
    if (!h || /access_token|error/.test(h)) return;
    const am = /^a\s*(\d{1,3})$/i.exec(h);
    if (am && AS.has('A' + am[1])) { q.value = 'A' + am[1]; startRoute('A' + am[1]); return; }
    if (h === 'info') { $('#ibtn').click(); return; }  // Link aus der FAQ zu den Quellen
    if (h === 'hier') { setTimeout(iAmHere, 300); return; }
    const gm = /^at=(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(h);  // z. B. aus Google Maps geteilt (Android-App)
    if (gm) { openAt(+gm[1], +gm[2]); return; }
    const tm = /^such=(.{2,300})$/.exec(h);  // geteilter Ort ohne Koordinaten, z. B. „Mer, A9, 06682 Stößen“
    if (tm) { findByText(tm[1]); return; }
    const om = /^op=(.{2,40})$/.exec(h);  // z. B. #op=Tesla von den Betreiberseiten
    if (om) { F.op = om[1].trim(); $('#fop').value = F.op; filterChanged(); toast(L('Filter: Betreiber enthält „' + F.op + '“', 'Filter: operator contains “' + F.op + '”')); return; }
    const sm = /^s=([A-Z]{2}-[-0-9.]+_[-0-9.]+)$/.exec(h);
    if (sm && siteByKey.has(sm[1])) {
      openDetail(siteByKey.get(sm[1]), true);
    } else if (sm && LAZY.some((c) => c.code === sm[1].slice(0, 2))) {  // geteilte Station in einem nachgeladenen Land
      const c = LAZY.find((x) => x.code === sm[1].slice(0, 2));
      loadLazy(c).then(() => { const x = siteByKey.get(sm[1]); if (x) openDetail(x, true); });
    } else if (sm && /^AT-/.test(sm[1])) {  // geteilte Station in Österreich: erst bei der E-Control nachladen
      const [la, lo] = sm[1].slice(3).split('_').map(Number);
      atFetch(la, lo, true).then(() => { const x = siteByKey.get(sm[1]); if (x) openDetail(x, true); else if (mapReady) map.easeTo({ center: [lo, la], zoom: 14 }); });
    }
  }
  // #at=Breite,Länge: Karte dorthin; liegt dort (≤ 300 m) eine bekannte Station, direkt ihre Bewertung öffnen.
  const waitFor = (ok, ms) => new Promise((res) => { const t0 = Date.now(); (function w() { if (ok() || Date.now() - t0 > ms) res(); else setTimeout(w, 250); })(); });
  async function openAt(la, lo) {
    if (!(Math.abs(la) <= 90 && Math.abs(lo) <= 180)) return;
    await waitFor(() => COUNTRIES.length && mapReady, 30000);  // Stationsdaten und Karte müssen da sein
    if (mapReady) map.easeTo({ center: [lo, la], zoom: 15 });
    await Promise.all(LAZY.filter((c) => { const [w, so, e, no] = c.bbox; return la >= so && la <= no && lo >= w && lo <= e; }).map((c) => loadLazy(c).catch(() => {})));
    if (inAT(la, lo)) await atFetch(la, lo);
    const s = nearestSite(la, lo, 0.3);
    if (s) { toast(L('Gefunden: ', 'Found: ') + (s.name || s.op), 3000); openForRating(s); }
    else toast(L('An diesem Ort ist kein Schnelllader bekannt.', 'No known fast charger at this place.'), 5000);
  }
  // #such=Text: Station aus einem geteilten Ort finden, wenn keine Koordinaten mitkommen (Google Maps gibt sie
  // ohne Cookies nicht heraus). Treffer = Betreiber/Name passt UND Postleitzahl oder Ort passt.
  const FIND_STOP = new Set(['ladestation', 'ladestationen', 'ladepark', 'ladesaule', 'schnellladestation', 'schnelllader', 'station',
    'charging', 'charger', 'gmbh', 'germany', 'deutschland', 'und', 'the', 'strasse', 'str', 'raststatte', 'autohof']);
  async function findByText(t) {
    await waitFor(() => COUNTRIES.length && mapReady, 30000);
    const plz = (/\b(\d{4,5})\b/.exec(t) || [])[1];
    const words = [...new Set(norm(t).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !/^a\d+$/.test(w) && !FIND_STOP.has(w)))];
    const has = (hay, w) => new RegExp('(^|[^a-z0-9])' + w + '([^a-z0-9]|$)').test(hay);
    const scored = [];
    sites.forEach((s) => {
      if (s.atPh) return;
      const byOp = words.filter((w) => has(s.search, w)).length;
      if (!byOp) return;
      const addr = norm(s.addr);
      const byPlace = (plz && s.addr.includes(plz) ? 2 : 0) + words.filter((w) => w.length >= 4 && has(addr, w)).length;
      if (byPlace) scored.push([s, byOp + byPlace]);
    });
    scored.sort((a, b) => b[1] - a[1]);
    const best = scored.length ? scored.filter((x) => x[1] === scored[0][1]).map((x) => x[0]) : [];
    if (best.length === 1) { toast(L('Gefunden: ', 'Found: ') + (best[0].name || best[0].op), 3000); openForRating(best[0]); return; }
    if (best.length > 1 && best.length <= 8) {
      detail = null; nearPick = best.map((s) => [s, null]); if (sheetSize() === 'small') setSheet('mid');
      renderNearPick(); fitTo(best.map((s) => [s.lat, s.lon]));
      return;
    }
    // Nichts Eindeutiges: den Ort (Teil mit Postleitzahl, ohne sie) in die Suche geben
    const part = t.split(',').find((x) => /\b\d{4,5}\b/.test(x)) || t.split(',')[0];
    q.value = part.replace(/\b\d{4,5}\b/, '').trim();
    lazyPlaces(); renderSugg(); q.focus();
    toast(L('Station nicht eindeutig gefunden – wähle den Ort.', 'Station not found exactly – pick the place.'), 5000);
  }

  // Android-App, Widget „Durchfahrt in der Nähe“: Die App fragt hier nach den nächsten grünen Ladern
  // zu ihrem Standort, damit das Widget dieselben Farben und Preise zeigt wie die Karte.
  // Ohne Österreich: E-Control-Daten dürfen nicht gespeichert werden. Der Standort bleibt auf dem Gerät.
  // all = true (Fahrmodus): auch die nachgeladenen Länder, die weiter weg liegen.
  if (IS_APP) window.glNearby = async function (la, lo, n, all) {
    await waitFor(() => COUNTRIES.length, 30000);
    await waitFor(() => lastStats || backend !== 'supabase', 10000);
    await Promise.all(LAZY.filter((c) => { const [w, so, e, no] = c.bbox; return all || la > so - 1 && la < no + 1 && lo > w - 1.5 && lo < e + 1.5; }).map((c) => loadLazy(c).catch(() => {})));
    const kx = 111.32 * Math.cos(la * Math.PI / 180);
    // Grün, mit „Ich rangiere sicher mit Anhänger“ auch Türkis (gleichrangig, nach Entfernung); g = Farbe für den Punkt im Widget
    const list = sites.filter((s) => s.cc !== 'AT' && !s.atPh && !isTruckOnly(s) && isGood(s))
      .map((s) => [s, Math.hypot((s.lat - la) * KY, (s.lon - lo) * kx)]).sort((a, b) => a[1] - b[1]).slice(0, n || 5)
      .map(([s, d]) => ({ k: s.key, t: s.name || s.op, o: s.name ? s.op : '', c: s.city || '', kw: s.kw, p: bestPrice(s), d: Math.round(d * 10) / 10, g: effStatus(s) }));
    return { at: await glInAT(la, lo, kx), list };
  };
  // Liegt der Standort in Österreich? Das Rechteck AT_BOX reicht bis München, darum im Zweifel der nächste Ort
  // aus den Ortsverzeichnissen (GeoNames) von Österreich und den Nachbarländern – nur geladen, wenn nötig.
  let glPlaces = null;
  async function glInAT(la, lo, kx) {
    if (!inAT(la, lo)) return false;
    glPlaces = glPlaces || Promise.all(['AT', 'DE', 'CH', 'IT', 'SI', 'CZ', 'SK', 'HU'].map((cc) => fetchJson('data/' + cc + '/orte.json' + V)
      .then((d) => (Array.isArray(d) ? d : (d && d.orte) || []).map((p) => [p[2], p[3], cc]), () => []))).then((a) => [].concat(...a));
    // Österreich und Deutschland sind gleich dicht erfasst (auch kleine Dörfer), die anderen Nachbarn dünner:
    // an deren Grenze im Zweifel nicht Österreich.
    let dAt = Infinity, dOther = Infinity;
    (await glPlaces).forEach(([pa, po, cc]) => { const d = Math.hypot((pa - la) * KY, (po - lo) * kx); if (cc === 'AT') dAt = Math.min(dAt, d); else dOther = Math.min(dOther, cc === 'DE' ? d : 0.6 * d); });
    return dAt < dOther;
  }

  const ICON = {
    share: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>',
    sat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15l5-5 4 4 3-3 6 6"/></svg>',
    sv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="6" r="3"/><path d="M8 21l1-8h6l1 8M6 17c-2 .5-3 1.2-3 2 0 1.7 4 3 9 3s9-1.3 9-3c0-.8-1-1.5-3-2"/></svg>',
    nav: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>',
  };
  function priceHtml(s) {
    const p = s.price, a = s.afir && s.afir.tag != null ? s.afir : null;
    if (!p && !a && s.padhoc != null) {
      return '<div class="sec price"><h4>' + L('Preise', 'Prices') + ' <span class="pbest' + (F.maxPrice != null && s.padhoc > F.maxPrice ? ' over' : '') + '">' + L('ab ', 'from ') + fmtEur(s.padhoc) + '</span></h4><table><tr><td>' + L('Ad hoc (Karte/QR)', 'Ad hoc (card/QR)') + '</td><td>' + esc(fmtEur(s.padhoc)) + '</td></tr></table><div class="note">' + (s.zusatz ? L('Ad-hoc-Preis laut Hinweis aus der Community, ohne Gewähr. Verbindlich ist der Preis vor dem Ladestart.', 'Ad hoc price as reported by the community, without guarantee. The price shown before charging is binding.') : s.eipa ? L('Ad-hoc-Preis laut polnischem Register EIPA, umgerechnet aus Złoty mit dem Referenzkurs der EZB, ohne Gewähr. Verbindlich ist der Preis vor dem Ladestart.', 'Ad hoc price from the Polish register EIPA, converted from złoty at the ECB reference rate, without guarantee. The price shown before charging is binding.') : s.src === 'pcpr' ? L('Ad-hoc-Energiepreis inkl. MwSt. laut offenen Daten des Betreibers, umgerechnet aus Pfund mit dem Referenzkurs der EZB, ohne Gewähr. Verbindlich ist der Preis vor dem Ladestart.', 'Ad hoc energy price incl. VAT from the operator’s open data, converted from pounds at the ECB reference rate, without guarantee. The price shown before charging is binding.') : s.cc !== 'NL' && REG[s.src] ? L('Energiepreis inkl. MwSt. laut ' + REG[s.src].de + ', ohne Gewähr. Verbindlich ist der Preis vor dem Ladestart.', 'Energy price incl. VAT according to ' + REG[s.src].en + ', without guarantee. The price shown before charging is binding.') : L('Energiepreis inkl. MwSt. laut Meldung des Betreibers an die NDW, ohne Gewähr. Verbindlich ist der Preis vor dem Ladestart.', 'Energy price incl. VAT as reported by the operator to NDW, without guarantee. The price shown before charging is binding.')) + '</div></div>';
    }
    if (!p && a) {
      return '<div class="sec price"><h4>' + L('Preise', 'Prices') + ' <span class="pbest">' + L('ab ', 'from ') + fmtEur(a.tag) + '</span></h4><table>' +
        afirRows(a).map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' + afirNote(a) + '</div>';
    }
    if (!p) return '<div class="sec price"><h4>' + L('Preis ohne Abo', 'Price without subscription') + '</h4><div class="note" style="margin-top:0">' + L('Für diesen Betreiber ist kein Preis hinterlegt. Verbindlich ist der Preis, der vor dem Start an der Säule oder in der App angezeigt wird.', 'No price is stored for this operator. The binding price is the one shown at the charger or in the app before you start.') + '</div></div>';
    const rng = (r) => r[0] === r[1] ? fmtEur(r[0]) : fmtEur(r[0]) + ' – ' + fmtEur(r[1]);
    const rows = a ? afirRows(a) : [[L('Ad hoc (Karte/QR)', 'Ad hoc (card/QR)'), p.adhoc ? rng(p.adhoc) : L('unbekannt', 'unknown')]];
    if (p.app) rows.push([L('App ohne Grundgebühr', 'App without monthly fee') + (p.appName ? ' (' + p.appName + ')' : ''), rng(p.app)]);
    if (s.adac != null) rows.push([L('ADAC e-Charge (Mitglieder)', 'ADAC e-Charge (members)'), fmtEur(s.adac) + (F.adac ? '' : L(' – im Filter ausgeschaltet', ' – switched off in the filter'))]);
    if (s.motion != null) rows.push([L('IONITY Motion (Abo 5,99 €/Monat)', 'IONITY Motion (subscription €5.99/month)'), L('ab ', 'from ') + fmtEur(s.motion) + (F.motion ? '' : L(' – im Filter ausgeschaltet', ' – switched off in the filter'))]);
    if (s.enbwm != null) rows.push([L('EnBW Ladetarif M (Abo 5,99 €/Monat, ACV 3,99 €)', 'EnBW tariff M (subscription €5.99/month, ACV €3.99)'), fmtEur(s.enbwm) + (F.enbwm ? '' : L(' – im Filter ausgeschaltet', ' – switched off in the filter'))]);
    const b = bestPrice(s);
    return '<div class="sec price"><h4>' + L('Preise', 'Prices') + ' <span class="pbest' + (b != null && F.maxPrice != null && b > F.maxPrice ? ' over' : '') + '">' + (b != null ? L('ab ', 'from ') + fmtEur(b) : '') + '</span></h4>' +
      '<table>' + rows.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' +
      (p.note ? '<div class="note" style="margin-top:6px">' + esc(p.note) + '</div>' : '') +
      (a ? afirNote(a) : '') +
      '<div class="note" style="margin-top:6px">' + (a ? L('Weitere Preise für ', 'More prices for ') : L('Betreiberpreis für ', 'Operator price for ')) + esc(p.label) + L(', Schnellladen (DC). Quelle: ', ', fast charging (DC). Source: ') + esc(p.src) + L('. Verbindlich ist der Preis vor dem Ladestart.', '. The price shown before charging starts is binding.') + '</div></div>';
  }
  function afirRows(a) {
    const rows = [[L('Ad hoc laut Betreiber', 'Ad hoc according to operator'), fmtEur(a.tag) + (a.nacht != null ? L(' (nachts ab ', ' (at night from ') + fmtEur(a.nacht) + ')' : '')]];
    if (a.fee != null) rows.push([L('Startgebühr je Ladevorgang', 'Start fee per session'), fmtEur(a.fee)]);
    if (a.block) rows.push([L('Blockiergebühr', 'Idle fee'), L('ab Minute ', 'from minute ') + a.block[0] + ': ' + fmtEur(a.block[1]) + L(' pro Minute', ' per minute')]);
    return rows;
  }
  function afirNote(a) {
    return '<div class="note" style="margin-top:6px">' + L('Ad-hoc-Preis aus den AFIR-Daten von ', 'Ad hoc price from the AFIR data of ') + esc(a.src.label) + ' (Mobilithek, ' + esc(a.src.lic) +
      L('), Stand ', '), as of ') + esc(String(AFIR_STAND).split('-').reverse().join('.')) + '.</div>';
  }
  function communityHtml(s) {
    const st = s.st;
    if (!st) return '<div class="note" style="margin-top:0">' + L('Noch keine Bewertung. Sei die erste Person, die diesen Standort bewertet.', 'No rating yet. Be the first to rate this site.') + '</div>';
    const tally = '<div class="tally">' +
      (st.ja ? '<span class="ja">' + st.ja + L('× Durchfahrt', '× drive-through') + '</span>' : '') +
      (st.rangieren ? '<span class="rangieren">' + st.rangieren + L('× ohne Abkoppeln, rangieren', '× no unhitching, manoeuvring') + '</span>' : '') +
      (st.eng ? '<span class="eng">' + st.eng + L('× nur wenn wenig los', '× only when quiet') + '</span>' : '') +
      (st.nein ? '<span class="nein">' + st.nein + L('× abkoppeln', '× unhitch') + '</span>' : '') +
      (st.ungeeignet ? '<span class="ungeeignet">' + st.ungeeignet + L('× ungeeignet', '× unsuitable') + '</span>' : '') +
      (einzeln(s) ? '<span class="einzeln">' + EINZELN_TXT + '</span>' : '') + '</div>';
    const notes = backend === 'demo'
      ? (s.mine && s.mine.note ? [{ status: s.mine.status, note: s.mine.note, updated_at: s.mine.t, is_mine: true }] : [])
      : (notesCache.get(s.key) || []).filter((r) => r.note);
    return tally + (notes.length ? '<ul class="notes">' + notes.slice(0, 10).map((r) =>
      '<li>' + esc(r.note) + '<small>' + esc(STATUS_TXT[r.status] || '') + ' · ' + fmtDate(r.updated_at) + (r.is_mine ? L(' · deine Bewertung', ' · your rating') : '') + '</small></li>').join('') + '</ul>' : '') +
      (st.last ? '<div class="note" style="margin-top:6px">' + L('Zuletzt bewertet am ', 'Last rated on ') + fmtDate(st.last) + '.</div>' : '');
  }
  // Hinweis zur geprüften Korrektur oder zu einer Durchfahrt, die der Betreiber nicht bestätigt
  function korrHtml(s) {
    const x = s.korr; if (!x) return '';
    const grund = esc(L(x.grund, x.grund_en) || '') + L(' Quelle: ', ' Source: ') + srcLink(x) + L(', geprüft am ', ', checked on ') + fmtDate(x.geprueft) + '. ';
    if (korrAktiv(s)) return '<div class="note korr ' + x.status + '"><b>' + L('Von Gespann-Lader geprüft: ', 'Checked by Gespann-Lader: ') + STATUS_TXT[x.status] + '.</b> ' + grund +
      L('Für die Farbe zählen nur Bewertungen ab dem ', 'Only ratings from ') + fmtDate(x.ab) + L('. Warst du mit Gespann dort? Dann bewerte bitte unten.', ' onwards count for the colour. Have you been there with a trailer? Please add your rating below.') + '</div>';
    if (korrigiert(s)) return '<div class="note">' + L('Für die Farbe zählen nur Bewertungen ab dem ', 'Only ratings from ') + fmtDate(x.ab) + L('.', ' onwards count for the colour.') + '</div>';
    if (inoffiziell(s)) return '<div class="note korr"><b>' + L('Durchfahrt nicht offiziell.', 'Drive-through not official.') + '</b> ' + L('Sie wurde von Nutzern gemeldet, der Betreiber bestätigt sie nicht. ', 'It was reported by users and is not confirmed by the operator. ') + grund + '</div>';
    return '';
  }
  function rateFormHtml(s) {
    if (backend === 'supabase' && !user) {
      return loginHtml('l', L('Zum Bewerten kurz anmelden – ohne Passwort, du bekommst einen Link und einen Code per E-Mail.', 'To rate, sign in quickly – no password, you get a link and a code by email.'));
    }
    const dis = saving ? ' disabled' : '';
    const m = s.mine;
    // Fünf Zeilen untereinander, jeweils ganz antippbar (Reihenfolge wie die Farben: günstig → ungeeignet)
    const opt = (k, de, en) => '<button type="button" data-s="' + k + '" aria-pressed="' + (pending === k) + '"' + dis + '>' + dotHtml(k) + '<span>' + L(de, en) + '</span></button>';
    return '<div class="rbtns" role="group" aria-label="' + L('Bewertung wählen', 'Choose a rating') + '">' +
      opt('ja', 'Durchfahrt möglich', 'Drive-through possible') +
      opt('rangieren', 'Ohne Abkoppeln, rangieren nötig', 'No unhitching, manoeuvring needed') +
      opt('eng', 'Nur wenn wenig los', 'Only when quiet') +
      opt('nein', 'Abkoppeln nötig', 'Unhitching needed') +
      opt('ungeeignet', 'Ungeeignet für Gespanne', 'Unsuitable for trailers') + '</div>' +
      '<ul class="rhelp">' + L(
      '<li><b>Durchfahrt möglich:</b> vorwärts rein und vorwärts raus, ohne andere Plätze zu blockieren – z. B. eigene Gespann-Plätze oder Säulen längs der Fahrspur.</li>' +
      '<li><b>Lange Stellplätze:</b> Das ganze Gespann passt in die Bucht, abkoppeln muss man nicht. Man muss aber rein- oder rausrangieren, oft rückwärts – typisch für neue Lkw-Ladeparks.</li>' +
      '<li><b>Nur wenn wenig los:</b> klappt ohne Abkoppeln, belegt aber mehrere Plätze oder die Fahrgasse.</li>' +
      '<li><b>Abkoppeln nötig:</b> mit Anhänger kommt man nicht an die Säule, z. B. wegen Bordstein, enger Buchten oder zu kurzer Kabel. Den Anhänger kann man aber in der Nähe abstellen.</li>' +
      '<li><b>Ungeeignet für Gespanne:</b> auch Abkoppeln hilft kaum – kein Platz, um den Anhänger abzustellen, Parkhaus, Säule am Straßenrand oder zu enge Zufahrt.</li>',
      '<li><b>Drive-through possible:</b> drive in forwards and out forwards without blocking other bays – e.g. dedicated trailer bays or chargers along the lane.</li>' +
      '<li><b>Long bays:</b> the whole rig fits into the bay, no unhitching needed. But you have to manoeuvre in or out, often in reverse – typical of new truck charging parks.</li>' +
      '<li><b>Only when quiet:</b> works without unhitching, but takes up several bays or the driving lane.</li>' +
      '<li><b>Unhitching needed:</b> with the trailer you can’t reach the charger, e.g. because of kerbs, narrow bays or short cables. But you can park the trailer nearby.</li>' +
      '<li><b>Unsuitable for trailers:</b> even unhitching hardly helps – no space to leave the trailer, multi-storey car park, roadside charger or too narrow an access.</li>') + '</ul>' +
      '<textarea class="n" id="note" maxlength="300" placeholder="' + L('Notiz, z. B. „Durchfahrt nur an Säule 3“ oder „Einfahrt zu eng“', 'Note, e.g. “drive-through only at charger 3” or “entrance too narrow”') + '"' + dis + '>' + esc(m ? m.note : '') + '</textarea>' +
      '<div class="act"><button class="btn" id="save"' + dis + '>' + (m ? L('Bewertung ändern', 'Change rating') : L('Speichern', 'Save')) + '</button>' +
      (m ? '<button class="btn ghost" id="del"' + dis + '>' + L('Löschen', 'Delete') + '</button>' : '') +
      (backend === 'supabase' && s.st ? '<button class="btn link" id="rep">' + L('Falsche Angabe melden', 'Report wrong information') + '</button>' : '') +
      '<span class="meta">' + (m && m.t ? L('von dir am ', 'by you on ') + fmtDate(m.t) : '') + '</span></div>' +
      '<div id="repbox" style="display:none"><textarea class="n" id="repreason" maxlength="500" placeholder="' + L('Was stimmt nicht?', 'What is wrong?') + '"></textarea><div class="act"><button class="btn ghost" id="repsend">' + L('Meldung senden', 'Send report') + '</button></div></div>' +
      (backend === 'demo' ? '<div class="note">' + L('Demo-Modus: Es ist noch keine Datenbank verbunden. Deine Bewertung wird nur in diesem Browser gespeichert.', 'Demo mode: no database connected yet. Your rating is only stored in this browser.') + '</div>' : '');
  }
  function renderDetail() {
    const s = detail; if (!s) return;
    const head = $('#sheethead'), body = $('#body');
    const keepScroll = body.dataset.site === String(s.i) ? body.scrollTop : 0;
    const noteDraft = $('#note') && body.dataset.site === String(s.i) ? $('#note').value : null;
    head.innerHTML = '<button class="backbtn" id="back">‹ ' + (route ? esc(route.a) + L('-Liste', ' list') : spende && spende.offen() ? L('Spende', 'Donation') : pro && pro.offen() ? L('Route', 'Route') : L('Liste', 'List')) + '</button>';
    $('#back').addEventListener('click', closeDetail);
    setTimeout(() => {
      const b1 = $('#share'), b2 = $('#sharecopy');
      if (b1) b1.onclick = () => navigator.share(IS_APP ? { title: 'Gespann-Lader', text: shareFull(s) }  // Link im Text: App 2.5.1 hängt sonst einen Google-Link an
        : { title: 'Gespann-Lader', text: shareText(s), url: shareUrl(s) }).catch(() => {});
      if (b2) b2.onclick = () => { try { navigator.clipboard.writeText(shareFull(s)).then(() => toast(L('Link kopiert – einfach in die Gruppe einfügen.', 'Link copied – just paste it into the group.'))); } catch (e) { prompt(L('Link kopieren:', 'Copy link:'), shareUrl(s)); } };
    }, 0);
    const chips = [];
    if (s.atPh && !s.atTried) { s.atTried = true; atFetch(s.lat, s.lon, true).then((ok) => { if (detail === s && s.atPh) { s.atNoData = true; renderDetail(); } }); }
    if (!s.atPh) chips.push('<span class="chip">' + L('bis ', 'up to ') + s.kw + ' kW</span>');
    if (!s.atPh) chips.push('<span class="chip">' + s.n + L(' Ladepunkt' + (s.n === 1 ? '' : 'e'), ' charging point' + (s.n === 1 ? '' : 's')) + '</span>');
    const plugs = [s.ccs && 'CCS', s.cha && 'CHAdeMO', s.mcs && 'MCS'].filter(Boolean).join(' · ');
    if (plugs) chips.push('<span class="chip">' + plugs + '</span>');
    if (s.term) chips.push('<span class="chip">' + L('Kartenterminal', 'Card terminal') + '</span>');
    if (!s.atPh) chips.push('<span class="chip">' + (s.h24 ? '24/7' : esc(s.hours || L('Öffnungszeiten unbekannt', 'Opening hours unknown'))) + '</span>');
    Object.keys(s.A).sort((a, b) => +a.slice(1) - +b.slice(1)).forEach((a) => chips.push('<span class="chip mwc">' + esc(a) + '</span>'));
    if (s.mw != null) chips.push('<span class="chip mwc">' + fmtKm(s.mw) + L(' zur Autobahn', ' to motorway') + (s.atE && s.mw <= 3 ? ' (' + esc(s.atE) + ')' : '') + '</span>');
    if (s.rest) chips.push('<span class="chip hint">' + L('Autohof / Rastanlage', 'Truck stop / service area') + '</span>');
    if (s.tnear) chips.push('<span class="chip hint">' + L('Lkw-Ladepark nebenan', 'Truck charging park next door') + '</span>');
    if (s.at) atLimits((s.at.raw.points || []).filter((p) => (p.electricityType || []).includes('DC'))).forEach((t) => chips.push('<span class="chip hint">' + esc(t) + '</span>'));
    if (s.since) chips.push('<span class="chip">' + L('seit ', 'since ') + esc(s.since.slice(0, 7).split('-').reverse().join('/')) + '</span>');
    const ll = navPos(s);
    const links = [
      ['https://www.google.com/maps/@?api=1&map_action=map&center=' + ll + '&zoom=19&basemap=satellite', ICON.sat, L('Luftbild Google', 'Aerial Google')],
      ['https://maps.apple.com/?ll=' + ll + '&z=19&t=k', ICON.sat, L('Luftbild Apple', 'Aerial Apple')],
    ].concat(IS_APP ? [] : [  // Android-App: Street View geht aus dem Luftbild
      ['https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + ll, ICON.sv, 'Street View'],
    ], [
      [navUrl(s), ICON.nav, L('Navigieren', 'Navigate')],
    ]).map(([h, ic, t]) => '<a href="' + h + '" target="_blank" rel="noopener">' + ic + '<span>' + t + '</span></a>').join('');
    body.innerHTML = '<div class="det">' +
      '<h3>' + esc(s.name || s.op) + '</h3>' +
      (s.name ? '<div class="op">' + esc(s.op) + '</div>' : '') +
      '<div class="addr">' + esc(s.addr) + '</div>' +
      (s.extra ? '<div class="extra">' + esc(s.extra) + '</div>' : '') +
      (s.pkwOk ? '<div class="note pkwok"><b>' + L('Lkw-Ladepark, auch für Pkw mit Anhänger.', 'Truck charging park, also for cars with trailers.') + '</b> ' + esc(s.pkwOk.hinweis || '') +
        L(' Quelle: ', ' Source: ') + srcLink(s.pkwOk) + '.' + (s.st ? '' : L(' Bewertet hat ihn mit Gespann noch niemand – wer dort war, bitte unten eintragen.', ' Nobody with a trailer has rated it yet – if you’ve been there, please add your rating below.')) + '</div>'
        : s.truck ? '<div class="warn"><b>' + L('Lkw-Ladepark.', 'Truck charging park.') + '</b> ' + L('Pkw-Ladekarten funktionieren hier meist nicht.', 'Car charging cards usually don’t work here.') + '</div>' : '') +
      '<div class="chips">' + chips.join('') + '</div>' +
      '<div class="links">' + links + '</div>' +
      '<div class="sharebar">' + (navigator.share ? '<button type="button" class="sharebtn" id="share">' + ICON.share + L(' Station teilen', ' Share station') + '</button>'
        : '<a class="sharebtn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(shareFull(s)) + '">' + ICON.share + L(' Per WhatsApp teilen', ' Share via WhatsApp') + '</a><button type="button" class="sharebtn alt" id="sharecopy">' + L('Link kopieren', 'Copy link') + '</button>') + '</div>' +
      '<div class="sec"><h4>' + L('Mit Gespann – Bewertungen', 'With a trailer – ratings') + '</h4>' + communityHtml(s) + korrHtml(s) +
      (s.opInfo ? '<div class="note opok"><b>' + L('Durchfahrt laut Betreiber.', 'Drive-through according to the operator.') + '</b> ' + esc(s.opInfo.hinweis || '') + L(' Quelle: ', ' Source: ') + srcLink(s.opInfo) + '. ' +
        (statusOf(s) ? L('Die Farbe richtet sich nach den Bewertungen.', 'The colour follows the ratings.') : L('Noch von niemandem aus der Community bestätigt.', 'Not yet confirmed by anyone from the community.')) + '</div>'
        : opTrailer(s) ? '<div class="note opok">' + L('Laut ' + esc(s.afir.src.label) + ' für Pkw mit Anhänger geeignet', 'Suitable for cars with trailers according to ' + esc(s.afir.src.label)) +
        (s.afir.len ? L(' (Stellplatzlänge ', ' (bay length ') + DEC(s.afir.len) + ' m)' : '') +
        L('. Angabe des Betreibers aus den AFIR-Daten – ', '. Operator information from the AFIR data – ') + (statusOf(s) ? L('die Farbe richtet sich nach den Bewertungen.', 'the colour follows the ratings.') : L('noch von niemandem bestätigt.', 'not yet confirmed by anyone.')) + '</div>'
        : truckPkw(s) ? '<div class="note rgok"><b>' + L('Lkw-Ladepark mit langen Stellplätzen.', 'Truck charging park with long bays.') + '</b> ' + L('Pkw sind hier zugelassen. Wo ein Sattelzug Platz hat, passt in aller Regel auch ein Gespann – abkoppeln muss man nicht, aber meist rein- und rausrangieren, oft rückwärts. Das ist eine Einschätzung von Gespann-Lader, keine Angabe des Betreibers. Je nach Auto reicht das Kabel nicht ganz bis zum Ladeanschluss. ', 'Cars are allowed here. Where an articulated lorry has room, a car with trailer usually fits too – no unhitching, but you will usually have to manoeuvre in and out, often in reverse. This is an assessment by Gespann-Lader, not an operator statement. Depending on the car, the cable may not quite reach the charging port. ') + (statusOf(s) ? L('Die Farbe richtet sich nach den Bewertungen.', 'The colour follows the ratings.') : L('Bitte bestätigen!', 'Please confirm!')) + '</div>' : '') + '</div>' +
      '<div class="sec"><h4>' + (s.mine ? L('Deine Bewertung', 'Your rating') : L('Selbst bewerten', 'Rate it yourself')) + '</h4>' + rateFormHtml(s) + '</div>' +
      (s.atPh ? '<div class="note">' + (s.atNoData ? L('Zu dieser Station liefert das Ladestellenverzeichnis der E-Control gerade keine Daten.', 'The E-Control register currently returns no data for this station.') : L('Stationsdaten werden beim Ladestellenverzeichnis der E-Control abgefragt …', 'Loading station data from the E-Control register …')) + '</div>' : s.at ? atPoints(s) : priceHtml(s)) +
      (REG[s.src] ? '<div class="note">' + L('Stationsdaten: ', 'Station data: ') + L(REG[s.src].de, REG[s.src].en) + L(', Stand ', ', as of ') + esc((STAND[s.cc] || '').split('-').reverse().join('.')) + '. ' : s.zusatz ? '<div class="note">' + L('Dieser Ladepark fehlt noch in den Registerdaten der Karte. Angaben: ', 'This charging park is not yet in the map’s register data. Source: ') + (s.zusatz.url ? '<a href="' + esc(s.zusatz.url) + '" target="_blank" rel="noopener">' + esc(s.zusatz.quelle || '') + '</a>' : esc(s.zusatz.quelle || '')) + '. ' : s.cc === 'AT' ? AT_SRC + '<div class="note">' : (s.cc === 'DK' || (s.osm && s.cc !== 'NL')) ? '<div class="note">' + L('Stationsdaten: OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL), Stand ', 'Station data: OpenStreetMap (© OpenStreetMap contributors, ODbL), as of ') + esc((STAND[s.cc] || '').split('-').reverse().join('.')) + '. ' : s.cc === 'NL' ? '<div class="note">' + (s.osm ? L('Stationsdaten: OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL), da dieser Standort in den NDW-Daten fehlt. Stand ', 'Station data: OpenStreetMap (© OpenStreetMap contributors, ODbL), as this site is missing from the NDW data. As of ') : L('Stationsdaten: offene Daten der NDW (Niederlande, CC0), Stand ', 'Station data: NDW open data (Netherlands, CC0), as of ')) + esc((STAND[s.cc] || '').split('-').reverse().join('.')) + '. ' : '<div class="note">' + L('Stationsdaten laut Ladesäulenregister der Bundesnetzagentur, Stand ', 'Station data from the German Federal Network Agency’s charging register, as of ') + esc((STAND[s.cc] || '').split('-').reverse().join('.')) + '. ') +
      L('Ob man mit Anhänger durchfahren kann, melden die Betreiber bisher kaum – die Bewertungen stammen von Nutzerinnen und Nutzern.', 'Operators rarely say whether you can drive through with a trailer – the ratings come from users.') + '</div></div>' + legalHtml;
    body.dataset.site = String(s.i);
    body.scrollTop = keepScroll;
    if (noteDraft != null && $('#note')) $('#note').value = noteDraft;
    body.querySelectorAll('.rbtns button').forEach((b) => {
      b.classList.toggle('on', b.dataset.s === pending);
      b.addEventListener('click', () => {
        pending = b.dataset.s;
        body.querySelectorAll('.rbtns button').forEach((x) => { x.classList.toggle('on', x.dataset.s === pending); x.setAttribute('aria-pressed', String(x.dataset.s === pending)); });
      });
    });
    const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };
    on('save', () => saveRating());
    on('del', deleteRating);
    bindLogin('l');
    on('rep', () => { $('#repbox').style.display = 'block'; });
    on('repsend', () => { sendReport($('#repreason').value); $('#repbox').style.display = 'none'; });
  }

  // ---------- account ----------
  function renderAcct() {
    if (pro) pro.konto();
    if (spende) spende.konto();
    const el = $('#acct'); if (!el) return;
    $('#ibadge').style.display = (backend === 'supabase' && user) ? 'block' : 'none';
    if (backend === 'demo') {
      el.innerHTML = L('<b>Demo-Modus.</b> Es ist noch keine Datenbank verbunden (siehe <code>config.js</code>). Bewertungen werden nur in diesem Browser gespeichert.', '<b>Demo mode.</b> No database connected yet (see <code>config.js</code>). Ratings are only stored in this browser.');
      return;
    }
    if (!user) {
      el.innerHTML = L('<b>Nicht angemeldet.</b> Zum Bewerten mit E-Mail anmelden – ohne Passwort, du bekommst einen Link und einen Code.', '<b>Not signed in.</b> Sign in with your email to rate – no password, you get a link and a code.') + loginHtml('a', '') + (spende ? spende.menue() : '');
      bindLogin('a');
      return;
    }
    el.innerHTML = L('Angemeldet als <b>', 'Signed in as <b>') + esc(user.email || '') + L('</b><br>Deine Bewertungen: <b>', '</b><br>Your ratings: <b>') + mineSites.size + '</b>' +
      '<div class="act"><button class="btn ghost" id="alogout">' + L('Abmelden', 'Sign out') + '</button></div>' + (spende ? spende.menue() : '');
    $('#alogout').addEventListener('click', logout);
  }

  // ---------- search ----------
  const q = $('#q'), sugg = $('#sugg');
  let suggItems = [];
  // Orte (nv = norm(Suchtext)), places ist nach Größe sortiert. Reihenfolge: die drei größten, die so anfangen, dann alle,
  // die genau so heißen (sonst verschwindet das Dorf „Berg“ hinter Bergisch Gladbach), dann weitere Anfänge, Treffer mit
  // Zusatz („Neuendorf Rügen“) und ab 3 Zeichen Namen, die den Text enthalten.
  const woerter = (t) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function findPlaces(nv) {
    const such = woerter(nv), top = [], genau = [], vorn = [], zusatz = [], drin = [];
    if (!such) return [];
    const [erstes, ...rest] = such.split(' ');
    for (const p of places) {
      const n = p[6] || (p[6] = woerter(norm(p[0])));
      if (n.startsWith(such)) (top.length < 3 ? top : n === such ? genau : vorn).push(p);
      else if (rest.length && n.startsWith(erstes) && ((t) => rest.every((w) => t.includes(' ' + w)))(' ' + n + ' ' + woerter(norm(p[1] || p[5])))) zusatz.push(p);
      else if (such.length >= 3 && n.includes(such)) drin.push(p);
    }
    return top.concat(genau, vorn, zusatz.filter((p) => p[6] === erstes), zusatz.filter((p) => p[6] !== erstes), drin);
  }
  // Stationen nach Betreiber, Name oder Adresse (ab 3 Zeichen, alle Suchwörter müssen passen)
  function findStations(nv) {
    // „Straße“ und „Str.“ gleich behandeln (das Register kürzt meist ab); ein angefangenes „Stra…“ zählt schon als „Str“
    const words = streetNorm(nv).split(/\s+/).filter(Boolean).map((w) => w.replace(/str(a|as|ass)?$/, 'str')), hits = [];
    for (const s of sites) {
      const t = s.findText || (s.findText = streetNorm(norm(s.op + ' ' + s.name + ' ' + s.addr)));
      if (words.every((w) => t.includes(w))) { hits.push(s); if (hits.length >= 40) break; }
    }
    return hits.sort((a, b) => (statusOf(b) ? 1 : 0) - (statusOf(a) ? 1 : 0) || b.kw - a.kw);
  }
  function renderSugg() {
    const v = q.value.trim();
    $('#qclear').style.display = v ? 'block' : 'none';
    if (!v) { sugg.style.display = 'none'; return; }
    const items = [];
    const am = v.match(/^a\s*(\d{1,3})$/i);
    if (am) {
      const pre = 'A' + am[1];
      [...AS].filter((a) => a === pre || a.startsWith(pre)).sort((a, b) => (a === pre ? -1 : 0) - (b === pre ? -1 : 0) || +a.slice(1) - +b.slice(1)).slice(0, 5)
        .forEach((a) => items.push({ type: 'a', a, html: '<span class="shield">' + a + '</span>' + L(' Schnelllader entlang der ', ' fast chargers along the ') + a }));
    }
    const nv = norm(v);
    if (nv.length >= 2) {
      findPlaces(nv).slice(0, 8 - Math.min(items.length, 3)).forEach((p) =>
        items.push({ type: 'p', p, html: esc(p[0]) + '<span class="k">' + esc(p[1] || p[5]) + '</span>' }));
    }
    if (nv.length >= 3) {
      const nPl = items.filter((it) => it.type === 'p').length;
      findStations(nv).slice(0, Math.max(3, 8 - items.length)).forEach((s) =>
        items.push({ type: 's', s, html: '⚡ ' + esc(s.name || s.op) + '<span class="k">' + esc((s.name ? s.op + ' · ' : '') + (s.city || s.cc)) + '</span>' }));
      if (nPl && items.length > 10) items.length = 10;
    }
    suggItems = items;
    if (!items.length) { sugg.innerHTML = '<button disabled>' + L('Nichts gefunden', 'Nothing found') + '</button>'; sugg.style.display = 'block'; return; }
    sugg.innerHTML = items.map((it, i) => '<button data-k="' + i + '">' + it.html + '</button>').join('');
    sugg.style.display = 'block';
    sugg.querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', () => pick(suggItems[+b.dataset.k])));
  }
  function pick(it) {
    if (!it) return;
    sugg.style.display = 'none'; q.blur();
    if (it.type === 'a') { q.value = it.a; startRoute(it.a); return; }
    if (it.type === 's') { q.value = it.s.name || it.s.op; if (route) endRoute(); openDetail(it.s, true); return; }
    q.value = it.p[0];
    if (route) endRoute();
    detail = null; redrawMarkers();
    if (sheetSize() === 'small') setSheet('mid');
    map.easeTo({ center: [it.p[3], it.p[2]], zoom: 11, offset: viewOffset(), duration: 800 });
  }
  q.addEventListener('input', renderSugg);
  q.addEventListener('focus', lazyPlaces);
  q.addEventListener('focus', renderSugg);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pick(suggItems[0]); } if (e.key === 'Escape') { sugg.style.display = 'none'; q.blur(); } });
  $('#qclear').addEventListener('click', () => { q.value = ''; renderSugg(); q.focus(); });
  document.addEventListener('click', (e) => { if (!$('#searchwrap').contains(e.target)) sugg.style.display = 'none'; });

  // ---------- filter panel ----------
  function syncFilterUi() {
    $('#fkw').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.v === F.minKw));
    syncLegend();
    $('#fprice').querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'x' ? null : +b.dataset.v) === F.maxPrice));
    $('#ftruck').checked = F.hideTruck; $('#fmw').checked = F.mw; $('#fterm').checked = F.term; $('#frest').checked = F.rest;
    $('#funk').checked = F.hideUnknown; $('#fadac').checked = F.adac; $('#fmotion').checked = F.motion; $('#fenbw').checked = F.enbwm;
    $('#fop').value = F.op;
    if ($('#frang')) $('#frang').checked = RANG_OK;  // fehlt in älteren Fassungen von index.html
  }
  function syncLegend() {
    const h = hidden();
    document.querySelectorAll('#legend button[data-k], #fstat button').forEach((b) => {
      const on = !h.has(b.dataset.k);
      b.classList.toggle('on', on); b.classList.toggle('off', !on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('#leghint').style.display = store('gl-leg-used') ? 'none' : '';
  }
  function toggleStat(k) {
    const h = new Set(hidden());
    const off = !h.has(k);
    if (off) h.add(k); else h.delete(k);
    F.hide = ST_KEYS.filter((x) => h.has(x)).join(',');
    store('gl-leg-used', 1);
    filterChanged();
    toast(h.size === ST_KEYS.length ? L('Alle Farben ausgeblendet. Antippen blendet sie wieder ein.', 'All colours hidden. Tap to show them again.') : ST_LABEL[k] + (off ? L(': ausgeblendet', ': hidden') : L(': wieder sichtbar', ': visible again')));
  }
  function filterChanged() { store('gl-filter-v5', F); syncFilterUi(); refreshAll(); atLoad(); }
  $('#fkw').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { F.minKw = +b.dataset.v; filterChanged(); } });
  $('#fstat').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) toggleStat(b.dataset.k); });
  // Nur in der Android-App: Legende einklappbar (verdeckt auf dem Handy viel Karte), ohne gespeicherte Wahl eingeklappt.
  // Auf der Website bleibt sie immer offen, der Knopf entfällt.
  function setLegMin(min, save) {
    const lg = $('#legend'), b = $('#legmin');
    lg.classList.toggle('min', min);
    b.textContent = min ? '▾' : L('einklappen ▴', 'collapse ▴');
    b.setAttribute('aria-expanded', String(!min));
    b.setAttribute('aria-label', min ? L('Legende aufklappen', 'Expand legend') : L('Legende einklappen', 'Collapse legend'));
    if (save) store('gl-leg-min', min ? 1 : 0);
  }
  if (LOGIN_IN_APP) { const legMinSaved = store('gl-leg-min'); $('#legmin').hidden = false; setLegMin(legMinSaved == null || !!legMinSaved, false); }
  $('#legend').addEventListener('click', (e) => {
    const lg = $('#legend');
    if (lg.classList.contains('min')) { setLegMin(false, true); return; }  // eingeklappt: Antippen klappt nur auf
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'legmin') setLegMin(true, true); else toggleStat(b.dataset.k);
  });
  syncLegend();
  $('#fprice').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { F.maxPrice = b.dataset.v === 'x' ? null : +b.dataset.v; filterChanged(); } });
  $('#ftruck').addEventListener('change', (e) => { F.hideTruck = e.target.checked; filterChanged(); });
  if ($('#frang')) $('#frang').addEventListener('change', (e) => { RANG_OK = e.target.checked; store('gl-rangier-ok', RANG_OK); refreshAll(); });
  $('#fmw').addEventListener('change', (e) => { F.mw = e.target.checked; filterChanged(); });
  $('#fterm').addEventListener('change', (e) => { F.term = e.target.checked; filterChanged(); });
  $('#frest').addEventListener('change', (e) => { F.rest = e.target.checked; filterChanged(); });
  $('#funk').addEventListener('change', (e) => { F.hideUnknown = e.target.checked; filterChanged(); });
  $('#fadac').addEventListener('change', (e) => { F.adac = e.target.checked; filterChanged(); });
  $('#fmotion').addEventListener('change', (e) => { F.motion = e.target.checked; filterChanged(); });
  $('#fenbw').addEventListener('change', (e) => { F.enbwm = e.target.checked; filterChanged(); });
  $('#fop').addEventListener('input', debounce(() => { F.op = $('#fop').value.trim(); filterChanged(); }, 250));
  $('#freset').addEventListener('click', () => { Object.assign(F, DEFAULTS); filterChanged(); });
  $('#fbtn').addEventListener('click', () => { syncFilterUi(); $('#fmodal').classList.add('open'); });
  $('#fclose').addEventListener('click', () => $('#fmodal').classList.remove('open'));
  $('#fmodal').addEventListener('click', (e) => { if (e.target.id === 'fmodal') $('#fmodal').classList.remove('open'); });
  $('#ibtn').addEventListener('click', () => { renderAcct(); $('#imodal').classList.add('open'); });
  $('#iclose').addEventListener('click', () => $('#imodal').classList.remove('open'));
  $('#imodal').addEventListener('click', (e) => { if (e.target.id === 'imodal') $('#imodal').classList.remove('open'); });

  // ---------- Verbrauch spenden ----------
  // Freiwillige Datenspende nach der Fahrt (docs/verbrauch-spenden.md). Nur in der App, gespeichert wird nur mit Konto über die
  // Datenbankfunktion verbrauch_spenden (supabase/verbrauch-spenden.sql), die alles noch einmal prüft. Die Kennung ist kein Schutz.
  // Der Schalter bleibt aus, bis Datenschutzerklärung und Einwilligung geprüft sind. Testen auf einem Gerät:
  // localStorage.setItem('gl-spende-test', 'true') in den DevTools der Test-App, dann neu laden.
  const SPENDE_AN = false;
  const SPENDE_FASSUNG = '2027-01';  // bei jeder Änderung an Einwilligung oder Kleingedrucktem erhöhen, alte Fassung in docs/ behalten
  // <spende-rein> Reine Funktionen ohne Seite und ohne Netz (Tests: tests/planer/spende.test.js)
  const spendeSichtbar = (an, kennung, test) => (an || test === true) && /GespannLaderApp\//.test(kennung);
  /** Kalendertag auf dem Gerät, „2027-01-31“ */
  const spendeTag = (t) => { const d = new Date(t), zwei = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + zwei(d.getMonth() + 1) + '-' + zwei(d.getDate()); };
  /** Bei der nächsten Planung nach der letzten Fahrt fragen, egal wann. merker = { datum, verbrauch, akku } der letzten Planung, regeln = { nein: Zahl der Absagen, gefragt: Datum der zuletzt nachgefragten Planung } */
  function spendeFaellig(merker, regeln, heute) {
    if (!merker || (regeln.nein || 0) >= 2 || regeln.gefragt === merker.datum) return false;
    return Date.parse(heute) > Date.parse(merker.datum);  // mehrere Planungen an einem Tag zählen als eine
  }
  /** kWh/100 km ↔ mi/kWh, in beide Richtungen gleich (Faktor wie in supabase/functions/_shared/planer/einheiten.js) */
  const spendeUm = (x) => 62.14 / x;
  /** Zahl aus einem Eingabefeld, Komma oder Punkt; null = keine Zahl oder außerhalb der Grenzen */
  function spendeZahl(text, min, max) {
    const t = String(text == null ? '' : text).trim().replace(',', '.').replace(/^[−–]/, '-');
    const x = /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
    return x >= min && x <= max ? x : null;
  }
  /** Verbrauch in kWh/100 km mit einer Nachkommastelle, null = außerhalb der Grenzen */
  function spendeKwh(text, einheit, min, max) {
    const x = spendeZahl(text, 0.1, 1000);
    if (x == null) return null;
    const k = Math.round((einheit === 'mikwh' ? spendeUm(x) : x) * 10) / 10;
    return k >= min && k <= max ? k : null;
  }
  /** Einheit gewechselt: nur umrechnen, was in der alten Einheit sinnvoll war. Wer „1,8“ tippt und dann mi/kWh wählt, meint 1,8 mi/kWh. */
  function spendeWechsel(text, von) {
    const k = spendeKwh(text, von, 9, 200);
    return k == null ? text : String(von === 'mikwh' ? k : Math.round(spendeUm(k) * 100) / 100);
  }
  const SPENDE_KLASSEN = ['offen', 'koffer-flach', 'koffer-hoch', 'pferd', 'boot-klein', 'boot-gross', 'falt', 'wohnwagen-klein', 'wohnwagen-gross', 'sonstiges'];
  const spendeKoffer = (klasse) => klasse === 'koffer-flach' || klasse === 'koffer-hoch';
  /** Formular prüfen: { daten } für die Datenbankfunktion oder { fehlt: Feldname }. Freiwillige Felder dürfen leer sein, aber nicht unsinnig. */
  function spendePruefen(f) {
    const kurz = (t) => String(t || '').trim().replace(/\s+/g, ' '), leer = (t) => !kurz(t);
    const d = { p_id: f.id, p_auto: kurz(f.auto) };
    if (d.p_auto.length < 2 || d.p_auto.length > 60) return { fehlt: 'auto' };
    if (!SPENDE_KLASSEN.includes(f.klasse)) return { fehlt: 'klasse' };
    d.p_klasse = f.klasse;
    d.p_klasse_text = f.klasse === 'sonstiges' ? kurz(f.klasseText) : null;
    if (d.p_klasse_text !== null && (d.p_klasse_text.length < 2 || d.p_klasse_text.length > 60)) return { fehlt: 'klasseText' };
    d.p_front_schraeg = spendeKoffer(f.klasse) ? !!f.front : null;
    d.p_verbrauch_mit = spendeKwh(f.mit, f.einheit, 10, 80);
    if (d.p_verbrauch_mit == null) return { fehlt: 'mit' };
    d.p_verbrauch_ohne = spendeKwh(f.ohne, f.einheit, 10, 80);
    if (d.p_verbrauch_ohne == null) return { fehlt: 'ohne' };
    d.p_tempo = Number(f.tempo);
    if (![80, 90, 100].includes(d.p_tempo)) return { fehlt: 'tempo' };
    if (!['flach', 'huegelig', 'bergig'].includes(f.gelaende)) return { fehlt: 'gelaende' };
    d.p_gelaende = f.gelaende;
    d.p_strecke_km = spendeZahl(f.strecke, 50, 5000);
    if (d.p_strecke_km == null) return { fehlt: 'strecke' };
    d.p_strecke_km = Math.round(d.p_strecke_km);
    d.p_anhaenger = kurz(f.anhaenger).slice(0, 60) || null;
    const zahlen = { geplant: ['p_verbrauch_geplant', () => spendeKwh(f.geplant, f.einheit, 9, 200)], akku: ['p_akku_kwh', () => spendeZahl(f.akku, 10, 300), 10],
      gewicht: ['p_gewicht_kg', () => spendeZahl(f.gewicht, 50, 5000), 1], hoehe: ['p_hoehe_m', () => spendeZahl(f.hoehe, 0.3, 4), 100], temperatur: ['p_temperatur', () => spendeZahl(f.temperatur, -30, 50), 1] };
    for (const k of Object.keys(zahlen)) {
      const [name, lies, genau] = zahlen[k], x = leer(f[k]) ? null : lies();
      if (x == null && !leer(f[k])) return { fehlt: k };
      d[name] = x == null || !genau ? x : Math.round(x * genau) / genau;
    }
    d.p_wind = f.wind || null;
    d.p_zielland = f.zielland || null;
    return { daten: d };
  }
  /** Was bei der nächsten Spende gleich bleibt: Auto, Anhänger und Verbrauch ohne Anhänger. Nicht das Gewicht, das hängt an der Ladung. */
  function spendeGespann(f) {
    const g = {};
    for (const k of ['einheit', 'auto', 'klasse', 'klasseText', 'front', 'ohne', 'anhaenger', 'akku', 'hoehe']) if (f[k]) g[k] = f[k];
    if (g.klasse !== 'sonstiges') delete g.klasseText;
    if (!spendeKoffer(g.klasse)) delete g.front;
    return g;
  }
  /** Was beim Wechsel der Anmeldung weg muss. id = Konto oder null, zuletzt = Konto davor. Ein Entwurf ohne Anmeldung bleibt, den braucht man nach dem Holen des Codes. */
  function spendeWeg(id, zuletzt, entwurf) {
    const entwurfWeg = !!((zuletzt && zuletzt !== id) || (!id && entwurf && entwurf.konto));
    return { entwurf: entwurfWeg, gespann: !id || entwurfWeg };
  }
  // </spende-rein>
  const loginStand = () => (user ? 'an' : loginSent ? 'code' + loginSent.at : loginPw ? 'pw' : 'aus');

  function startSpende() {
    const MERKER = 'gl-spende-merker', REGELN = 'gl-spende-regeln', ENTWURF = 'gl-spende-entwurf', GESPANN = 'gl-spende-gespann', OFFEN = 'gl-spende-offen';
    const KLASSEN = {
      offen: [L('Offen / flach beladen', 'Open / low load'), L('ohne Aufbau, Ladung unterhalb des Autodachs', 'no superstructure, load below the car’s roof')],
      'koffer-flach': [L('Koffer flach', 'Box, low'), L('nicht höher als das Auto', 'not higher than the car')],
      'koffer-hoch': [L('Koffer hoch', 'Box, high'), L('höher als das Auto, auch hohe Plane', 'higher than the car, including high tarpaulins')],
      pferd: [L('Pferdeanhänger', 'Horse trailer'), ''],
      'boot-klein': [L('Boot klein', 'Boat, small'), L('nicht breiter und nicht höher als das Auto', 'neither wider nor higher than the car')],
      'boot-gross': [L('Boot groß', 'Boat, large'), L('breiter oder höher als das Auto', 'wider or higher than the car')],
      falt: [L('Falt- oder Miniwohnwagen', 'Folding or mini caravan'), L('während der Fahrt flach oder sehr klein', 'low or very small while driving')],
      'wohnwagen-klein': [L('Wohnwagen klein', 'Caravan, small'), L('bis 1.500 kg zulässige Gesamtmasse', 'up to 1,500 kg maximum permitted mass')],
      'wohnwagen-gross': [L('Wohnwagen groß', 'Caravan, large'), L('über 1.500 kg', 'over 1,500 kg')],
      sonstiges: [L('Sonstiges', 'Other'), L('kurz beschreiben', 'describe briefly')],
    };
    const GELAENDE = { flach: L('flach', 'flat'), huegelig: L('hügelig', 'hilly'), bergig: L('bergig', 'mountainous') };
    const WIND = { wenig: L('wenig Wind', 'little wind'), gegenwind: L('Gegenwind', 'headwind'), rueckenwind: L('Rückenwind', 'tailwind'), seitenwind: L('Seitenwind', 'crosswind') };
    const LAENDER = 'AL AT BA BE BG CH CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV ME MK NL NO PL PT RO RS SE SI SK XK'.split(' ');
    let landName = (c) => c;
    try { const n = new Intl.DisplayNames([LANG], { type: 'region' }); landName = (c) => (c ? n.of(c) : c); } catch (e) { /* dann das Kürzel */ }
    const FEHLT = {
      auto: L('Bitte das Automodell eingeben.', 'Please enter the car model.'),
      klasse: L('Bitte die Anhängerklasse wählen.', 'Please choose the trailer class.'),
      klasseText: L('Bitte den Anhänger kurz beschreiben.', 'Please describe the trailer briefly.'),
      mit: L('Verbrauch mit Anhänger: bitte 10 bis 80 kWh/100 km (etwa 0,8 bis 6,2 mi/kWh).', 'Consumption with trailer: please enter 10 to 80 kWh/100 km (about 0.8 to 6.2 mi/kWh).'),
      ohne: L('Verbrauch ohne Anhänger: bitte 10 bis 80 kWh/100 km (etwa 0,8 bis 6,2 mi/kWh).', 'Consumption without trailer: please enter 10 to 80 kWh/100 km (about 0.8 to 6.2 mi/kWh).'),
      tempo: L('Bitte das Tempo wählen.', 'Please choose the speed.'),
      gelaende: L('Bitte das Gelände wählen.', 'Please choose the terrain.'),
      strecke: L('Gemessene Strecke: bitte mindestens 50 km.', 'Measured distance: please enter at least 50 km.'),
      geplant: L('„Womit hattest du gerechnet?“ passt nicht. Bitte prüfen oder leer lassen.', '“What had you expected?” doesn’t look right. Please check it or leave it empty.'),
      akku: L('Akkugröße: bitte 10 bis 300 kWh oder leer lassen.', 'Battery size: please enter 10 to 300 kWh or leave it empty.'),
      gewicht: L('Gewicht: bitte 50 bis 5.000 kg oder leer lassen.', 'Weight: please enter 50 to 5,000 kg or leave it empty.'),
      hoehe: L('Höhe: bitte 0,3 bis 4 Meter oder leer lassen.', 'Height: please enter 0.3 to 4 metres or leave it empty.'),
      temperatur: L('Temperatur: bitte −30 bis 50 °C oder leer lassen.', 'Temperature: please enter −30 to 50 °C or leave it empty.'),
    };
    const FREIWILLIG = ['anhaenger', 'geplant', 'akku', 'gewicht', 'hoehe', 'wind', 'temperatur', 'zielland'];
    const vergiss = (k) => { try { localStorage.removeItem(k); } catch (e) { /* egal */ } };
    const regeln = () => store(REGELN) || {};
    const heute = () => spendeTag(Date.now());
    const merker = () => { const m = store(MERKER); return m && m.datum ? m : null; };

    let seite = null;            // null (zu) | 'form' | 'danke' | 'meine'
    let f = null, einwilligung = false, loginNoetig = false, sendet = false, fehler = '', gezeigterLogin = null;
    let frage = false;           // Nachfrage steht gerade im Formular der Routenplanung
    let groesse = 'mid';           // Listenbereich vor dem Öffnen
    let umgerechnet = {};          // zuletzt umgerechnete Felder: { alt, neu }
    let zuletzt = null;            // zuletzt angemeldetes Konto
    let ladung = 0;                // zählt die Abfragen von „Meine Spenden“, nur die neueste gilt
    let liste = null, listeVon = null, frageLoeschen = null;  // „Meine Spenden“: null = lädt, false = Fehler

    // Aufräumen: Entwurf nach einem Tag
    { const e = store(ENTWURF); if (e && !(Date.now() - e.zeit < 864e5)) vergiss(ENTWURF); }

    function neuesFormular() {
      umgerechnet = {};
      const e = store(ENTWURF);
      if (e && e.f && Date.now() - e.zeit < 864e5) return e.f;
      const g = (user && store(GESPANN)) || {}, m = merker(), einheit = (g.einheit || (store('gl-pro-form') || {}).einheit) === 'mikwh' ? 'mikwh' : 'kwh100';
      const schreibe = (x) => (x == null ? '' : DEC(x));
      return Object.assign({}, g, { id: crypto.randomUUID(), einheit, vorlage: !!g.auto, akku: schreibe(m && m.akku) || g.akku || '',
        geplant: schreibe(m && m.verbrauch ? (einheit === 'mikwh' ? Math.round(spendeUm(m.verbrauch) * 100) / 100 : m.verbrauch) : null) });
    }
    const merkeEntwurf = () => store(ENTWURF, { zeit: Date.now(), f, konto: !!user });
    const merkerText = () => { try { return localStorage.getItem(MERKER); } catch (e) { return null; } };

    // ---------- Formular ----------
    const gruppe = (k, name, inhalt, hinweis) => '<div class="fgroup" data-feld="' + k + '"><label class="lbl" for="sp-' + k + '">' + name + '</label>' + inhalt + (hinweis ? '<small class="sp-hinweis">' + hinweis + '</small>' : '') + '</div>';
    const feld = (k, ph, mehr, einheit) => '<div class="sp-wert"><input class="txt" id="sp-' + k + '" data-f="' + k + '" autocomplete="off" ' + (mehr || 'maxlength="60"') + ' placeholder="' + esc(ph) + '" value="' + esc(f[k]) + '">' + (einheit ? '<span>' + einheit + '</span>' : '') + '</div>';
    const zahlFeld = (k, ph, einheit) => feld(k, ph, 'inputmode="decimal" maxlength="7"', einheit);
    const wahl = (k, name, werte) => '<div class="fgroup" data-feld="' + k + '"><div class="lbl" id="sp-' + k + '-l">' + name + '</div><div class="seg" role="group" aria-labelledby="sp-' + k + '-l">' +
      werte.map(([v, t]) => '<button type="button" data-sp="wahl" data-k="' + k + '" data-v="' + v + '" aria-pressed="' + (String(f[k]) === String(v)) + '"' + (String(f[k]) === String(v) ? ' class="on"' : '') + '>' + t + '</button>').join('') + '</div></div>';
    const auswahl = (k, name, werte) => gruppe(k, name, '<select class="txt" id="sp-' + k + '" data-f="' + k + '"><option value="">' + L('keine Angabe', 'not specified') + '</option>' +
      werte.map(([v, t]) => '<option value="' + v + '"' + (f[k] === v ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>');
    function formHtml() {
      const e = f.einheit === 'mikwh' ? 'mi/kWh' : 'kWh/100&nbsp;km', mph = (k, m) => k + ' km/h' + (LANG === 'en' ? '<br>(' + m + ' mph)' : '');
      const bsp = (k, m) => (f.einheit === 'mikwh' ? m : k);
      return '<div class="sp-titel">' + L('Magst du Gespann-Lader deine Verbrauchsdaten spenden?', 'Would you like to donate your consumption data to Gespann-Lader?') + '</div>' +
        '<p>' + L('Im Moment hilft Gespann-Lader vor allem denen, die schon eine Weile mit E-Auto und Anhänger unterwegs sind. Du kannst sicher gut abschätzen, wie viel dein Gespann auf der nächsten Tour verbraucht. Bald kommen aber neue E-Gespann-Piloten dazu, für die der Sommerurlaub die erste Reise mit Anhänger ist.',
          'At the moment, Gespann-Lader mainly helps people who have been towing with an electric car for a while. You can probably estimate well how much your rig will use on the next trip. But soon there will be new drivers for whom the summer holiday is their first journey with a trailer.') + '</p>' +
        '<details class="sp-mehr"><summary>' + L('Warum?', 'Why?') + '</summary><p>' +
        L('Wenn es Daten von echten Fahrten mit verschiedenen Anhängern gibt, kann die Routenplanung ihnen sagen, ob der angenommene Verbrauch realistisch ist. Aus den Fahrten mit meinem kleinen Tomplan TF 5SP kann ich niemandem raten, der mit einem Hobby Prestige 720 losfährt, gut 9 Meter lang.',
          'With data from real trips with different trailers, the route planner can tell them whether the consumption they assume is realistic. My own trips with my small Tomplan TF 5SP don’t let me advise anyone setting off with a Hobby Prestige 720, a good 9 metres long.') + '</p><p>' +
        L('Alles bleibt wie versprochen ohne Tracking. Deshalb setze ich auf Freiwilligkeit und darauf, dass ich E-Motoristen immer als hilfsbereit erlebt habe. Wenn du deine Erfahrung teilst, freue ich mich riesig. Wenn nicht, nehme ich es dir nicht übel.',
          'As promised, everything stays free of tracking. That’s why I rely on people volunteering, and on my experience that EV drivers have always been helpful. If you share your experience, I’ll be delighted. If not, no hard feelings.') + '</p></details>' +
        gruppe('auto', L('Automodell', 'Car model'), feld('auto', L('z. B. Tesla Model Y Long Range', 'e.g. Tesla Model Y Long Range')),
          f.vorlage ? L('Auto und Anhänger sind aus deiner letzten Spende übernommen. Bitte kurz prüfen.', 'Car and trailer are taken from your last donation. Please check them briefly.') : '') +
        '<div class="fgroup" data-feld="klasse"><div class="lbl" id="sp-klasse-l">' + L('Anhängerklasse', 'Trailer class') + '</div><div class="sp-klassen" role="radiogroup" aria-labelledby="sp-klasse-l">' +
        SPENDE_KLASSEN.map((k) => '<label><input type="radio" name="spklasse" data-f="klasse" value="' + k + '"' + (f.klasse === k ? ' checked' : '') + '><span>' + KLASSEN[k][0] + (KLASSEN[k][1] ? '<small>' + KLASSEN[k][1] + '</small>' : '') + '</span></label>').join('') + '</div></div>' +
        '<div id="sp-koffer"' + (spendeKoffer(f.klasse) ? '' : ' hidden') + '><label class="tog"><input type="checkbox" data-f="front"' + (f.front ? ' checked' : '') + '> <span>' + L('abgerundete oder schräge Front', 'rounded or sloping front') + '</span></label></div>' +
        '<div id="sp-sonst"' + (f.klasse === 'sonstiges' ? '' : ' hidden') + '>' + gruppe('klasseText', L('Was für ein Anhänger?', 'What kind of trailer?'), feld('klasseText', L('z. B. Verkaufsanhänger', 'e.g. catering trailer'))) + '</div>' +
        wahl('einheit', L('Verbrauch in', 'Consumption in'), [['kwh100', 'kWh/100&nbsp;km'], ['mikwh', 'mi/kWh']]) +
        gruppe('mit', L('Verbrauch mit Anhänger laut Bordcomputer', 'Consumption with trailer according to the car'), zahlFeld('mit', bsp(L('z. B. 35', 'e.g. 35'), L('z. B. 1,8', 'e.g. 1.8')), e)) +
        gruppe('ohne', L('Verbrauch ohne Anhänger auf der Autobahn', 'Consumption without trailer on the motorway'), zahlFeld('ohne', bsp(L('z. B. 20', 'e.g. 20'), L('z. B. 3,1', 'e.g. 3.1')), e)) +
        wahl('tempo', L('Tempo mit Anhänger', 'Speed with trailer'), [[80, mph(80, 50)], [90, mph(90, 56)], [100, mph(100, 62)]]) +
        wahl('gelaende', L('Gelände', 'Terrain'), Object.entries(GELAENDE)) +
        gruppe('strecke', L('Gemessene Strecke', 'Measured distance'), zahlFeld('strecke', L('z. B. 320', 'e.g. 320'), 'km'), L('mindestens 50 km', 'at least 50 km (31 miles)')) +
        '<details class="sp-mehr" id="sp-freiwillig"><summary>' + L('Freiwillige Angaben', 'Optional details') + '</summary>' +
        gruppe('anhaenger', L('Anhängermodell', 'Trailer model'), feld('anhaenger', L('z. B. Hobby Prestige 720', 'e.g. Hobby Prestige 720'))) +
        gruppe('geplant', L('Womit hattest du gerechnet?', 'What had you expected?'), zahlFeld('geplant', '', e)) +
        gruppe('akku', L('Akkugröße netto', 'Usable battery size'), zahlFeld('akku', L('z. B. 77', 'e.g. 77'), 'kWh')) +
        '<div class="sp-zwei">' + gruppe('gewicht', L('Gewicht des Anhängers', 'Trailer weight'), zahlFeld('gewicht', L('z. B. 1400', 'e.g. 1400'), 'kg')) +
        gruppe('hoehe', L('Höhe des Anhängers', 'Trailer height'), zahlFeld('hoehe', L('z. B. 2,6', 'e.g. 2.6'), 'm')) +
        auswahl('wind', 'Wind', Object.entries(WIND)) + gruppe('temperatur', L('Temperatur', 'Temperature'), feld('temperatur', L('z. B. 18', 'e.g. 18'), 'maxlength="5"', '°C')) + '</div>' +
        auswahl('zielland', L('Zielland', 'Destination country'), LAENDER.map((c) => [c, landName(c)]).sort((a, b) => a[1].localeCompare(b[1], LANG))) + '</details>' +
        '<label class="sp-ja" data-feld="einwilligung"><input type="checkbox" id="sp-ja"' + (einwilligung ? ' checked' : '') + '><span>' +
        L('Ich bin einverstanden, dass Gespann-Lader meine Angaben auswertet und daraus Empfehlungen und Übersichten erstellt, auch mit Hilfe von KI-Diensten. Zusammengefasst und ohne Bezug zu meinem Namen oder Konto dürfen die Ergebnisse an Dritte weitergegeben werden, zum Beispiel an Navi-Apps, Automobil- und Anhängerhersteller. Eine solche Weitergabe kann auch gegen Entgelt erfolgen, etwa um zum Erhalt des Projekts beizutragen.',
          'I agree that Gespann-Lader may analyse my details and use them to create recommendations and overviews, also with the help of AI services. In aggregated form and without reference to my name or account, the results may be passed on to third parties, for example navigation apps and car and trailer manufacturers. This may also be done for a fee, for example to help keep the project going.') + '</span></label>' +
        '<div class="note">' + L('Gespeichert mit deinem Konto, damit du deine Einträge löschen kannst. Start, Ziel und Route fragen wir nicht ab. Unter „Meine Spenden“ kannst du löschen und damit deine Einwilligung widerrufen. Was schon in Auswertungen oder bei Dritten ist, lässt sich nicht zurückholen.',
          'Stored with your account so that you can delete your entries. We don’t ask for start, destination or route. Under “My donations” you can delete entries and thereby withdraw your consent. What is already part of analyses or with third parties cannot be taken back.') +
        ' <a href="/datenschutz.html" data-sp="datenschutz">' + L('Datenschutz', 'Privacy') + '</a></div>' +
        '<div id="sp-fehler" role="alert"></div><div id="sp-login"></div>' +
        '<button type="button" class="btn sp-los" id="sp-los" data-sp="senden">' + L('Spenden', 'Donate') + '</button>';
    }
    function bindeForm() {
      $('#body .spende').addEventListener('input', (e) => {
        if (e.target.id === 'sp-ja') { einwilligung = e.target.checked; return; }
        const k = e.target.dataset.f;
        if (!k) return;
        f[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
        if (k === 'klasse') { $('#sp-koffer').hidden = !spendeKoffer(f.klasse); $('#sp-sonst').hidden = f.klasse !== 'sonstiges'; }
        merkeEntwurf();
      });
      zeigeStand();
    }
    /** Fehler, Anmeldung und Knopf. Der Rest des Formulars bleibt stehen, damit beim Anmelden nichts verloren geht. */
    function zeigeStand() {
      if (!$('#sp-los')) return;
      $('#sp-fehler').innerHTML = fehler ? '<div class="sp-rot">' + esc(fehler) + '</div>' : '';
      $('#body .spende').querySelectorAll('input,select,button').forEach((x) => { x.disabled = sendet; });  // sonst ginge eine Änderung während des Sendens verloren
      $('#sp-los').textContent = sendet ? L('Wird gespeichert …', 'Saving …') : L('Spenden', 'Donate');
      zeigeLogin(loginNoetig ? L('<b>Zum Spenden bitte anmelden.</b> Ohne Passwort, du bekommst einen Code per E-Mail. Deine Eingaben bleiben erhalten.', '<b>Please sign in to donate.</b> No password, you get a code by email. Your entries are kept.') : '');
    }
    function zeigeLogin(text) {
      const stand = text ? loginStand() : '', box = $('#sp-login');
      if (!box || (stand === gezeigterLogin && box.innerHTML)) return;
      gezeigterLogin = stand;
      box.innerHTML = !text ? '' : user ? '<div class="sp-box">' + L('Du bist angemeldet. Tippe jetzt noch einmal auf „Spenden“.', 'You are signed in. Now tap “Donate” once more.') + '</div>' : '<div class="sp-box">' + text + loginHtml('sp', '') + '</div>';
      if (text && !user) bindLogin('sp');
    }
    function zeigeFeld(k) {
      if (FREIWILLIG.includes(k)) $('#sp-freiwillig').open = true;
      const el = $('#body [data-feld="' + k + '"]');
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      const ein = el.querySelector('input,select,button');
      if (ein) ein.focus({ preventScroll: true });
    }
    async function senden() {
      if (sendet) return;
      const { daten, fehlt } = spendePruefen(f);
      fehler = '';
      if (fehlt) { zeigeStand(); toast(FEHLT[fehlt], 5000); zeigeFeld(fehlt); return; }
      if (!einwilligung) { zeigeStand(); toast(L('Ohne dein Einverständnis können wir die Daten nicht speichern.', 'We cannot store the data without your consent.'), 5000); zeigeFeld('einwilligung'); return; }
      if (!user) { loginNoetig = true; merkeEntwurf(); zeigeStand(); $('#sp-login').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      loginNoetig = false; sendet = true; zeigeStand();
      let antwort = null;
      const planung = merkerText();
      try {
        const { data, error } = await sb.rpc('verbrauch_spenden', Object.assign({ p_einwilligung: SPENDE_FASSUNG + '-' + LANG }, daten));
        antwort = error ? null : data;
      } catch (e) { /* kein Netz */ }
      sendet = false;
      if (antwort === 'ok') {
        vergiss(ENTWURF); if (f && user) store(GESPANN, spendeGespann(f));  // nicht, wenn inzwischen abgemeldet
        if (merkerText() === planung) vergiss(MERKER);  // nicht den einer neuen Planung während des Sendens
        f = null; einwilligung = false; liste = null; ladung++; frage = false;
        if (seite === 'form') { seite = 'danke'; if (!detail && !nearPick && !route) { $('#body').scrollTop = 0; zeichne(); } }
        else { toast(DANKE, 4000); if (seite === 'meine') ladeListe(); }
        return;
      }
      fehler = antwort === 'limit' ? L('Über dein Konto sind heute schon 10 Spenden gekommen. Morgen geht es weiter, deine Eingaben bleiben einen Tag erhalten.', 'Your account has already made 10 donations today. You can continue tomorrow, your entries are kept for one day.')
        : L('Das Speichern hat nicht geklappt. Deine Eingaben sind noch da, bitte versuch es später noch einmal.', 'Saving didn’t work. Your entries are still here, please try again later.');
      zeigeStand();
      if ($('#sp-fehler')) $('#sp-fehler').scrollIntoView({ block: 'center' });
    }
    const DANKE = L('Danke! Deine Fahrt hilft dem nächsten Gespann.', 'Thank you! Your trip helps the next rig.');

    // ---------- Meine Spenden ----------
    const kwh = (x) => DEC(Number(x)) + ' kWh/100 km';
    const monat = (d) => { const [j, m] = String(d).split('-'); return new Date(+j, m - 1, 1).toLocaleDateString(L('de-DE', 'en-GB'), { month: 'long', year: 'numeric' }); };
    function spendeHtml(s) {
      const da = (x, text) => (x == null || x === '' ? null : text), klasse = (KLASSEN[s.klasse] || [s.klasse])[0];
      const zeilen = [
        [monat(s.monat), klasse + (s.klasse_text ? ': ' + s.klasse_text : ''), s.front_schraeg ? L('abgerundete oder schräge Front', 'rounded or sloping front') : null, s.anhaenger],
        [kwh(s.verbrauch_mit) + L(' mit Anhänger', ' with trailer'), kwh(s.verbrauch_ohne) + L(' ohne Anhänger', ' without trailer'), da(s.verbrauch_geplant, L('gerechnet mit ', 'expected ') + kwh(s.verbrauch_geplant))],
        [s.tempo + ' km/h', GELAENDE[s.gelaende] || s.gelaende, s.strecke_km + ' km', da(s.akku_kwh, L('Akku ', 'battery ') + DEC(Number(s.akku_kwh)) + ' kWh'), da(s.gewicht_kg, s.gewicht_kg + ' kg'), da(s.hoehe_m, DEC(Number(s.hoehe_m)) + L(' m hoch', ' m high')),
          WIND[s.wind] || s.wind, da(s.temperatur, s.temperatur + ' °C'), da(s.zielland, L('Ziel ', 'to ') + landName(s.zielland))],
      ];
      return '<li><div class="t">' + esc(s.auto) + '</div>' + zeilen.map((z) => '<div class="m">' + esc(z.filter(Boolean).join(' · ')) + '</div>').join('') + '<div class="act">' +
        (frageLoeschen === s.id ? '<span class="m">' + L('Wirklich löschen?', 'Really delete?') + '</span><button type="button" class="btn sp-weg" data-sp="wirklich" data-id="' + esc(s.id) + '">' + L('Löschen', 'Delete') + '</button><button type="button" class="btn ghost" data-sp="behalten">' + L('Behalten', 'Keep') + '</button>'
          : '<button type="button" class="btn link" data-sp="loeschen" data-id="' + esc(s.id) + '">' + L('Löschen', 'Delete') + '</button>') + '</div></li>';
    }
    function meineHtml() {
      if (!user) return '<div id="sp-login"></div>';
      const neu = '<button type="button" class="btn sp-los" data-sp="oeffnen">' + L('Verbrauch spenden', 'Donate consumption data') + '</button>';
      if (liste === false) return '<div class="sp-rot" role="alert">' + L('Deine Spenden konnten nicht geladen werden.', 'Your donations could not be loaded.') + '</div><div class="act"><button type="button" class="btn ghost" data-sp="meine">' + L('Noch einmal versuchen', 'Try again') + '</button></div>';
      if (!liste) return '<p>' + L('Wird geladen …', 'Loading …') + '</p>';
      if (!liste.length) return '<p>' + L('Du hast noch nichts gespendet.', 'You haven’t donated anything yet.') + '</p>' + neu;
      return '<div class="note">' + L('Mit dem Löschen widerrufst du deine Einwilligung für diesen Eintrag. Was schon in Auswertungen oder bei Dritten ist, lässt sich nicht zurückholen.', 'Deleting an entry withdraws your consent for it. What is already part of analyses or with third parties cannot be taken back.') + '</div>' +
        '<ul class="sp-liste">' + liste.map(spendeHtml).join('') + '</ul>' + neu;
    }
    async function ladeListe() {
      if (!user) return;
      const von = listeVon = user.id, nr = ++ladung;
      liste = null;
      const { data, error } = await sb.from('verbrauchsspenden').select('*').order('monat', { ascending: false }).then((r) => r, (e) => ({ error: e }));
      if (listeVon !== von || nr !== ladung) return;  // inzwischen ab- oder umgemeldet, gespendet oder neu abgefragt
      liste = error ? false : data;
      if (liste && !liste.length) vergiss(GESPANN);
      if (seite === 'meine' && $('#body .spende')) zeichne();
    }
    async function loesche(id) {
      const { data, error } = await sb.from('verbrauchsspenden').delete().eq('id', id).select('id').then((r) => r, (e) => ({ error: e }));
      frageLoeschen = null;
      if (error || !data.length) toast(L('Löschen hat nicht geklappt. Bitte versuch es später noch einmal.', 'Deleting didn’t work. Please try again later.'), 5000);
      else { if (liste) { liste = liste.filter((s) => s.id !== id); if (!liste.length) vergiss(GESPANN); } else { vergiss(GESPANN); ladeListe(); } toast(L('Spende gelöscht', 'Donation deleted')); }
      if (seite === 'meine' && $('#body .spende')) zeichne();
    }

    // ---------- Anzeige ----------
    function zeichne() {
      const head = $('#sheethead'), body = $('#body');
      delete body.dataset.site;
      gezeigterLogin = null;
      head.innerHTML = '<h2 class="sp-kopf">' + (seite === 'meine' ? L('Meine Spenden', 'My donations') : L('Verbrauch spenden', 'Donate consumption data')) + '</h2><button class="backbtn sp-x" data-sp="zu" aria-label="' + L('Schließen', 'Close') + '">✕</button>';
      body.innerHTML = '<div class="spende">' + (seite === 'form' ? formHtml() : seite === 'meine' ? meineHtml()
        : '<p class="sp-danke">' + DANKE + '</p><div class="act"><button type="button" class="btn" data-sp="zu">' + L('Fertig', 'Done') + '</button><button type="button" class="btn ghost" data-sp="meine">' + L('Meine Spenden', 'My donations') + '</button></div>') + '</div>';
      if (seite === 'form') bindeForm();
      if (seite === 'meine' && !user) zeigeLogin(L('<b>Bitte anmelden,</b> um deine Spenden zu sehen.', '<b>Please sign in</b> to see your donations.'));
    }
    function oeffne(was) {
      $('#imodal').classList.remove('open');
      nearPick = null;
      if (route) endRoute();
      if (detail) closeDetail();
      if (!seite) groesse = sheetSize() === 'big' ? 'big' : 'mid';
      seite = was;
      if (was === 'form') { f = f || neuesFormular(); fehler = ''; loginNoetig = false; } else { frageLoeschen = null; ladeListe(); }
      $('#body').scrollTop = 0;
      setSheet('big');
      zeichne();
    }
    function zu() { seite = null; $('#body').scrollTop = 0; setSheet(groesse); renderList(); }

    // ---------- Nachfrage nach der Fahrt ----------
    function absage() {
      store(REGELN, Object.assign(regeln(), { nein: (regeln().nein || 0) + 1 }));
      frage = false;
      document.querySelectorAll('.sp-frage').forEach((x) => x.remove());
    }

    const AKTION = {
      oeffnen: () => oeffne('form'),
      eintragen: () => { frage = false; oeffne('form'); },
      nein: absage,
      meine: () => oeffne('meine'),
      zu, senden,
      wahl: (b) => {
        const k = b.dataset.k, v = b.dataset.v;
        if (k === 'einheit') {
          if (f.einheit === v) return;
          ['mit', 'ohne', 'geplant'].forEach((x) => {
            if (!f[x]) return;
            const alt = f[x], vorher = umgerechnet[x];
            f[x] = vorher && vorher.neu === alt ? vorher.alt : DEC(spendeWechsel(alt, f.einheit));  // hin und zurück: wieder genau das Eingetippte
            umgerechnet[x] = { alt, neu: f[x] };
          });
          const auf = $('#sp-freiwillig').open, oben = $('#body').scrollTop;
          f.einheit = v; merkeEntwurf(); zeichne();
          $('#sp-freiwillig').open = auf; $('#body').scrollTop = oben;
          return;
        }
        f[k] = v; merkeEntwurf();
        b.parentElement.querySelectorAll('button').forEach((x) => { const an = x === b; x.classList.toggle('on', an); x.setAttribute('aria-pressed', an); });
      },
      loeschen: (b) => { frageLoeschen = b.dataset.id; const oben = $('#body').scrollTop; zeichne(); $('#body').scrollTop = oben; },
      behalten: () => { frageLoeschen = null; const oben = $('#body').scrollTop; zeichne(); $('#body').scrollTop = oben; },
      wirklich: (b) => { b.disabled = true; loesche(b.dataset.id); },
      // Die Seite wird verlassen: danach geht das Formular mit dem Entwurf wieder auf
      datenschutz: () => { merkeEntwurf(); try { sessionStorage.setItem(OFFEN, '1'); } catch (e) { /* egal */ } },
    };
    document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-sp]'); if (b && AKTION[b.dataset.sp]) AKTION[b.dataset.sp](b); });
    try { if (sessionStorage.getItem(OFFEN)) { sessionStorage.removeItem(OFFEN); f = neuesFormular(); seite = 'form'; setSheet('big'); } } catch (e) { /* egal */ }
    window.addEventListener('pageshow', () => { try { sessionStorage.removeItem(OFFEN); } catch (e) { /* egal */ } });

    return {
      offen: () => !!seite,
      schliesse: () => { seite = null; },
      ebenen: () => (seite ? [zu] : []),
      /** Statt der Liste zeigen. true = erledigt. Schon Gezeigtes bleibt stehen, damit beim Tippen nichts verloren geht. */
      zeige() {
        if (!seite) return false;
        if (seite === 'meine' && user && !listeVon) ladeListe();  // Konto gewechselt, während etwas anderes zu sehen war
        if (!$('#body .spende')) zeichne();
        return true;
      },
      /** Anmeldung hat sich geändert */
      konto() {
        if (listeVon && (!user || user.id !== listeVon)) { liste = null; listeVon = null; }
        if (!seite || !$('#body .spende')) return;
        if (seite === 'form') zeigeStand();
        else if (seite === 'meine') {
          if (user && !listeVon) { ladeListe(); zeichne(); }
          else if (!user && (!$('#sp-login') || gezeigterLogin !== loginStand())) zeichne();
        }
      },
      /** Zeile oben im Formular der Routenplanung (pro.js): bei der nächsten Planung an einem anderen Tag, je Planung nur einmal */
      frage() {
        const m = merker();
        if (!frage && spendeFaellig(m, regeln(), heute())) { frage = true; store(REGELN, Object.assign(regeln(), { gefragt: m.datum })); }
        if (!frage) return '';
        return '<div class="sp-frage"><button type="button" class="sp-x" data-sp="nein" aria-label="' + L('Schließen', 'Close') + '">✕</button><span>' + L('Unterwegs gewesen? Wie viel hat dein Gespann wirklich gebraucht?', 'Been on the road? How much did your rig really use?') + '</span>' +
          '<div><button type="button" class="btn" data-sp="eintragen">' + L('Eintragen', 'Enter') + '</button><button type="button" class="btn ghost" data-sp="nein">' + L('Nicht jetzt', 'Not now') + '</button></div></div>';
      },
      /** An- oder Abmeldung steht fest (id = null: niemand), auch ohne Abmeldeknopf. Vorlage und Entwurf gehören zum bisherigen Konto. */
      wechsel(id) {
        const e = store(ENTWURF), weg = spendeWeg(id, zuletzt, e);
        zuletzt = id;
        if (weg.gespann) vergiss(GESPANN);
        if (weg.entwurf) { vergiss(ENTWURF); f = null; einwilligung = false; if (seite === 'form') { if ($('#body .spende')) zu(); else seite = null; } }
        else if (id && e && !e.konto) store(ENTWURF, Object.assign(e, { konto: true }));
      },
      /** Routenplanung geschlossen: in dieser Sitzung nicht noch einmal fragen */
      frageZu() { frage = false; },
      /** Zeile unter dem fertigen Routenplan (pro.js) */
      hinweis: () => ((regeln().nein || 0) >= 2 ? '' : '<div class="note">' + L('Nach der Fahrt kannst du deinen echten Verbrauch spenden. Das hilft dem nächsten Gespann.', 'After the trip you can donate your real consumption. It helps the next rig.') + ' <button type="button" class="sp-link" data-sp="oeffnen">' + L('Mehr dazu', 'Learn more') + '</button></div>'),
      menue: () => '<div class="act sp-menue"><button type="button" class="btn ghost" data-sp="oeffnen">' + L('Verbrauch spenden', 'Donate consumption data') + '</button><button type="button" class="btn ghost" data-sp="meine">' + L('Meine Spenden', 'My donations') + '</button></div>',
      /** Planung fertig: nur Datum, angenommener Verbrauch und Akkugröße, nur auf diesem Gerät */
      geplant(anfrage) {
        const v = anfrage.verbrauch;
        frage = false;
        store(MERKER, { datum: heute(), verbrauch: Math.round((v.einheit === 'mikwh' ? spendeUm(v.wert) : v.wert) * 10) / 10, akku: anfrage.kapazitaetKwh });
      },
    };
  }
  if (spendeSichtbar(SPENDE_AN, navigator.userAgent, store('gl-spende-test')) && CFG.supabaseUrl) spende = startSpende();

  // ---------- Zurück-Taste der Android-App ----------
  // <zurueck>
  // Die App geht bei „Zurück“ einen Eintrag im Verlauf zurück und schließt sich erst, wenn es keinen mehr gibt (MainActivity,
  // canGoBack). Deshalb bekommt jede Ebene, die man öffnet, einen Eintrag: { ebene: 1, 2, … }. Angelegt wird er beim Öffnen,
  // nie während des Zurückgehens: Einträge ohne Fingertipp davor überspringt die WebView, dann schlösse sich die App.
  // Nur in der App, im Browser bleibt alles wie bisher.
  const MIT_ZURUECK = /GespannLaderApp\//.test(navigator.userAgent) && !!window.navigation;
  let stelle = 0, rueckwaerts = false, selbst = false;
  /** Was offen ist, von oben nach unten: je Ebene, wie sie geschlossen wird, genauso wie mit dem Knopf auf der Seite */
  function ebenen() {
    const offen = [], fenster = [$('#dmodal'), $('#imodal'), $('#fmodal')].find((m) => m.classList.contains('open'));
    if (fenster) offen.push(() => fenster.classList.remove('open'));
    if (sugg.style.display === 'block') offen.push(() => { sugg.style.display = 'none'; q.blur(); });
    if (detail) offen.push(closeDetail);
    if (nearPick) offen.push(() => { nearPick = null; renderList(); });
    if (spende) offen.push(...spende.ebenen());
    if (pro) offen.push(...pro.ebenen());
    if (route) offen.push(endRoute);
    return offen;
  }
  function verlaufAbgleichen() {
    if (selbst) return;  // der eigene Schritt zurück ist noch unterwegs
    const alle = window.navigation.entries(), i = window.navigation.currentEntry.index;
    let dahinter = 0;  // Einträge dieser Seite hinter dem jetzigen
    while (dahinter < i && alle[i - 1 - dahinter].sameDocument) dahinter++;
    const soll = ebenen().length, ist = Math.min(dahinter, (history.state && history.state.ebene) || 0);
    if (soll > ist) for (let k = ist + 1; k <= soll; k++) history.pushState({ ebene: k }, '');
    else {
      const weg = soll ? ist - soll : dahinter;  // mit Knöpfen Geschlossenes abräumen; ist nichts offen, alles
      if (weg) { selbst = true; history.go(-weg); }
    }
    stelle = window.navigation.currentEntry.index;
  }
  window.addEventListener('popstate', () => {
    if (!MIT_ZURUECK) return;
    const i = window.navigation.currentEntry.index;
    rueckwaerts = i < stelle;
    stelle = i;
    if (!rueckwaerts) return;  // neuer Eintrag durch einen Link mit #…: übernimmt hashchange
    if (selbst) selbst = false;
    else for (let n = ebenen().length - ((history.state && history.state.ebene) || 0); n > 0; n--) { const zu = ebenen()[0]; if (zu) zu(); }
    setHash(detail ? 's=' + detail.key : route ? route.a : '');  // der ältere Eintrag trägt noch die Adresse von damals
    verlaufAbgleichen();
  });
  window.addEventListener('hashchange', () => { if (!rueckwaerts) applyHash(); });  // beim Zurückgehen nichts wieder öffnen
  if (MIT_ZURUECK) {
    // Jede Ansicht zeigt sich an der Kopfzeile der Liste, an einem Fenster oder an den Suchvorschlägen
    const beobachter = new MutationObserver(verlaufAbgleichen);
    beobachter.observe($('#sheethead'), { childList: true });
    [$('#dmodal'), $('#imodal'), $('#fmodal'), sugg].forEach((el) => beobachter.observe(el, { attributes: true }));
  }
  // </zurueck>

  // ---------- Routenplanung (Gespann-Lader Pro) ----------
  // Nur in der App mit der Kennung „GespannLaderPro/1“ (Bauschalter PRO, android/app/build.gradle). Im Browser und in der
  // APK von GitHub wird nichts geladen und nichts angezeigt. Das blendet nur aus, es ist kein Schutz (docs/gespann-lader-pro.md).
  const PRO_V = '?v=20270102b';  // bei jeder Änderung an pro.js oder pro.css erhöhen
  function startPro() {
    window.GL_PRO = {
      L, esc, toast, store, norm, fmtKm, fmtEur, DEC, COLORS, STATUS_TXT, dotHtml, CFG, navUrl, getPos, setSheet, sheetSize, fitBox,
      loginHtml, bindLogin, renderList, lazyPlaces, findPlaces, findStations,
      anmelden: (p) => { pro = p; },
      karte: () => (mapReady ? map : null),
      angemeldet: () => backend === 'supabase' && !!user,
      loginStand, spende,
      zugang: async () => { const { data } = await sb.auth.getSession(); return data && data.session ? data.session.access_token : null; },
      autobahnZu: () => { nearPick = null; if (spende) spende.schliesse(); if (route) endRoute(); if (detail) closeDetail(); },
      // Von den Kartenfiltern gelten nur die, die auch der Planer kennt
      filter: () => ({ minKw: F.minKw, maxPreis: F.maxPrice, preisUnbekanntAus: F.hideUnknown, rangierenOk: RANG_OK, tarife: { adac: F.adac, motion: F.motion, enbwm: F.enbwm } }),
      filterOeffnen: () => $('#fbtn').click(),
      // Farbe wie auf der Karte (Nutzer, sonst Betreiberangabe, sonst Lkw-Park) und woher sie kommt, wie statusQuelle in
      // regeln.js. null = Land oder Bewertungen noch nicht geladen.
      bewertung: (key) => {
        const s = siteByKey.get(key);
        return s && lastStats ? { status: effStatus(s) || 'unbewertet', quelle: korrAktiv(s) ? 'geprueft' : statusOf(s) ? 'nutzer' : opTrailer(s) ? 'betreiber' : truckPkw(s) ? 'abgeleitet' : null,
          einzeln: einzeln(s), inoffiziell: inoffiziell(s) } : null;
      },
      bewertungenNeu: loadStats,
      geladen: (key) => COUNTRIES.length > 0 && !LAZY.some((c) => c.code === key.slice(0, 2) && lazyState[c.code] !== 'da'),
      laden: (keys) => Promise.all(LAZY.filter((c) => keys.some((k) => k.startsWith(c.code))).map(loadLazy)),
      async stationZeigen(key) {
        const c = LAZY.find((x) => x.code === key.slice(0, 2));
        if (c) await loadLazy(c);
        const s = siteByKey.get(key);
        if (s) openDetail(s, true);
        return !!s;
      },
    };
    const css = document.createElement('link'), js = document.createElement('script');
    css.rel = 'stylesheet'; css.href = BASE + 'pro.css' + PRO_V;
    js.src = BASE + 'pro.js' + PRO_V;
    document.head.append(css, js);
  }
  if (/\bGespannLaderPro\/1\b/.test(navigator.userAgent)) startPro();

  // ---------- boot ----------
  async function boot() {
    try {
      // Daten-URLs ohne App-Version und ohne Datum: GitHub Pages liefert ETag/Last-Modified und max-age=600,
      // der Browser fragt also spätestens nach 10 Minuten nach und bekommt bei unveränderten Dateien nur
      // „304 Not Modified“. Neue Daten der Workflows kommen so von selbst an, ein App-Update lädt keine Daten neu.
      V = '?f=' + DATA_FORMAT;
      const countries = await fetchJson('data/countries.json' + V);
      const [datas, mw, afir, removedList, pkwOkList, opInfoList, zusatz, korrekturen] = await Promise.all([
        Promise.all(countries.filter((c) => !c.lazy).map((c) => fetchJson(c.file + V, 60000).then((d) => [c.code, d]))),
        fetchJson('data/mw.json' + V).catch(() => []),
        fetchJson('data/DE/afir.json' + V).catch(() => null),
        fetchJson('data/DE/removed.json' + V).catch(() => null),
        fetchJson('data/DE/lkw-ausnahmen.json' + V).catch(() => null),
        fetchJson('data/DE/betreiber-angaben.json' + V).catch(() => null),
        fetchJson('data/DE/zusatz.json' + V).catch(() => null),
        fetchJson('data/bewertungs-korrekturen.json' + V).catch(() => null),
      ]);
      const removed = new Set(((removedList && removedList.sites) || []).map((x) => x.key));
      datas.forEach(([cc, d]) => decodeCountry(cc, d, removed));
      // Ladeparks außerhalb des Registers: nur, solange das Register dort noch nichts vom selben Betreiber hat
      if (zusatz && zusatz.sites) {
        const de = sites.filter((s) => s.cc === 'DE');
        zusatz.sites = zusatz.sites.filter((r) => !((zusatz.meta || [])[r[2]] || {}).betreiber?.some((b) => de.some((s) => dist(r[0], r[1], s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(b))));
        decodeCountry('DE', Object.assign({ places: [] }, zusatz), removed);
        // Ausdrückliche Betreiberangabe zur Durchfahrt (z. B. NEW Niederzissen) → wie „Durchfahrt laut Betreiber“
        sites.forEach((x) => { if (x.zusatz && x.zusatz.hinweis && !x.opInfo) x.opInfo = { hinweis: x.zusatz.hinweis, quelle: x.zusatz.quelle_kurz || x.zusatz.quelle, url: x.zusatz.url }; });
      }
      applyPkwOk(pkwOkList);
      applyOpInfo(opInfoList);
      KORR = korrekturen; applyKorrekturen(KORR);
      COUNTRIES = countries; LAZY = countries.filter((c) => c.lazy && c.bbox); lazyExtra = { removed, pkwOkList, opInfoList };
      applyAfir(afir);
      MW = mw;
      places.sort((a, b) => b[4] - a[4]);
    } catch (e) {
      $('#loading').textContent = L('Die Ladesäulendaten konnten nicht geladen werden.', 'The charging station data could not be loaded.');
      return;
    }
    renderStand(COUNTRIES);
    $('#loading').style.display = 'none';
    if (AT_KEY && $('#ecinfo')) $('#ecinfo').hidden = false;
    renderList();
    initBackend();
    try { await initMap(); } catch (e) { toast(L('Die Karte konnte nicht gestartet werden.', 'The map could not be started.'), 5000); }
    redrawMarkers();
    renderList();
    applyHash();
  }
  boot();
})();
