/* Gespann-Lader – Web-App
 * Karte: MapLibre GL + OpenFreeMap · Bewertungen: Supabase (oder Demo-Modus im Browser)
 */
(function () {
  'use strict';
  const CFG = window.GL_CONFIG || {};

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
  const fmtKm = (v) => (v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)) + ' km';
  const fmtEur = (v) => v.toFixed(2).replace('.', ',') + ' €';
  const fmtDate = (t) => { try { return new Date(t).toLocaleDateString('de-DE'); } catch (e) { return ''; } };
  const KX = 111.32 * Math.cos(51 * Math.PI / 180), KY = 110.57;
  const dist = (a, b, c, d) => Math.hypot((a - c) * KY, (b - d) * KX);
  const COLORS = { ja: '#1f8f4e', eng: '#d48806', nein: '#cf3d3d', ungeeignet: '#24292f', open: '#3a6ea5', truck: '#9aa1a9' };
  const STATUS_TXT = { ja: 'Durchfahrt möglich', eng: 'Nur wenn wenig los', nein: 'Abkoppeln nötig', ungeeignet: 'Ungeeignet für Gespanne' };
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
      const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return await r.json();
    } finally { if (tm) clearTimeout(tm); }
  }

  // ---------- state ----------
  const DEFAULTS = { minKw: 100, hide: '', hideTruck: true, mw: false, term: false, rest: false, op: '', maxPrice: 0.62, hideUnknown: false, adac: true, motion: false, enbwm: false };
  const F = Object.assign({}, DEFAULTS, store('gl-filter-v4') || {});
  // Bewertungsfilter: früher ein Auswahlknopf (stat), jetzt einzeln ausblendbare Farben (hide)
  const ST_KEYS = ['ja', 'eng', 'nein', 'ungeeignet', 'open'];
  const ST_LABEL = { ja: 'Durchfahrt', eng: 'Nur wenn wenig los', nein: 'Abkoppeln', ungeeignet: 'Ungeeignet für Gespanne', open: 'Noch nicht bewertet' };
  if ('stat' in F) { F.hide = ({ ja: 'eng,nein,ungeeignet,open', offen: 'ja,eng,nein,ungeeignet', 'ohne-nein': 'nein,ungeeignet' })[F.stat] || ''; delete F.stat; }
  let HIDs = null, HID = new Set();
  function hidden() { if (HIDs !== F.hide) { HIDs = F.hide; HID = new Set(F.hide ? F.hide.split(',') : []); } return HID; }
  let sites = [], places = [], axes = {}, MW = [], STAND = {}, PSTAND = '';
  const grid = new Map();
  const siteByKey = new Map();
  const AS = new Set();
  let map = null, mapReady = false, hasGlyphs = true;
  let route = null, detail = null, pending = null, saving = false;
  // backend
  let backend = 'demo', sb = null, user = null;
  let ratedSites = new Set();   // sites with community stats
  let mineSites = new Set();    // sites with own rating
  let notesCache = new Map();   // statKey -> [{status,note,updated_at,is_mine}]

  // ---------- data ----------
  const keyOf = (cc, lat, lon) => cc + '-' + lat.toFixed(4) + '_' + lon.toFixed(4);
  const cellOf = (lat, lon) => Math.round(lat / 0.01) + ':' + Math.round(lon / 0.01);

  function decodeCountry(cc, d, removed) {
    STAND[cc] = d.stand; PSTAND = d.priceStand || PSTAND;
    Object.assign(axes, d.axes || {});
    const prices = d.prices || [], adac = d.adac || {}, motion = d.motion || {}, enbwm = d.enbwm || {}, opPrice = d.opPrice || [];
    d.places.forEach((p) => places.push([p[0], p[1], p[2], p[3], p[4], cc]));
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
        st: null, statKey: null, mine: null,
      };
      s.key = keyOf(cc, s.lat, s.lon);
      const parts = s.addr.split(', ');
      s.city = (parts[parts.length - 1] || '').replace(/^\d{4,5}\s*/, '');
      s.search = norm(s.op + ' ' + s.name);
      siteByKey.set(s.key, s);
      const c = cellOf(s.lat, s.lon);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push(s);
      sites.push(s);
    });
  }
  // Lkw-Ladeparks mit Freigabe für Pkw mit Anhänger (data/DE/lkw-ausnahmen.json):
  // trotz Lkw-Filter sichtbar, normale Bewertungsfarbe, aber KEINE automatische Bewertung.
  function applyPkwOk(list) {
    ((list && list.sites) || []).forEach((x) => {
      sites.forEach((s) => { if (s.truck && dist(x.lat, x.lon, s.lat, s.lon) < 0.15) s.pkwOk = x; });
    });
  }
  const isTruckOnly = (s) => s.truck && !s.pkwOk;
  const hereBtn = '<button class="here" id="here"><b>Ich bin an einem Lader</b><span>Standort bestimmen und direkt bewerten</span></button>';
  // Zeichenreihenfolge: Bei überlappenden Punkten liegt die günstigste Farbe oben.
  const DRAW_ORDER = { ja: 6, eng: 5, nein: 4, open: 3, ungeeignet: 2, truck: 1 };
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
  const nRatings = (st) => st.ja + st.eng + st.nein + st.ungeeignet;
  function statusOf(s) {
    const st = s.st;
    if (!st || !nRatings(st)) return null;
    const m = Math.max(st.ja, st.eng, st.nein, st.ungeeignet);
    if (st.ungeeignet === m) return 'ungeeignet';   // bei Gleichstand die vorsichtigere Einschätzung
    if (st.nein === m) return 'nein';
    if (st.eng === m) return 'eng';
    return 'ja';
  }
  // Betreiber meldet "für Pkw mit Anhänger/Wohnwagen geeignet" (AFIR-Daten über die Mobilithek)
  const opTrailer = (s) => !!(s.opInfo || (s.afir && s.afir.trailer));
  // Betreiberangaben zur Durchfahrt (data/DE/betreiber-angaben.json): grün „laut Betreiber“, Community hat Vorrang.
  function applyOpInfo(list) {
    ((list && list.sites) || []).forEach((x) => {
      sites.forEach((s) => {
        if (dist(x.lat, x.lon, s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(x.betreiber)) s.opInfo = x;
      });
    });
  }
  function effStatus(s) { return statusOf(s) || (opTrailer(s) ? 'ja' : null); }
  let lastStats = null, lastMine = null;  // für nachgeladene Standorte (Österreich) erneut anwenden
  function applyStats(rows) {
    lastStats = rows;
    (rows || []).forEach((r) => { if (/^AT-/.test(r.site_key) && !siteFor(r.site_key, r.lat, r.lon)) atPlaceholder(r); });
    ratedSites.forEach((s) => { s.st = null; s.statKey = null; });
    ratedSites = new Set();
    (rows || []).forEach((r) => {
      const s = siteFor(r.site_key, r.lat, r.lon); if (!s) return;
      const st = s.st || { ja: 0, eng: 0, nein: 0, ungeeignet: 0, last: null };
      st.ja += r.n_ja | 0; st.eng += r.n_eng | 0; st.nein += r.n_nein | 0; st.ungeeignet += r.n_ungeeignet | 0;
      if (!st.last || (r.last_at && r.last_at > st.last)) st.last = r.last_at;
      s.st = st; s.statKey = s.statKey || r.site_key; ratedSites.add(s);
    });
    refreshAll();
  }
  function applyMine(rows) {
    lastMine = rows;
    mineSites.forEach((s) => { s.mine = null; });
    mineSites = new Set();
    (rows || []).forEach((r) => {
      const s = siteFor(r.site_key, r.lat, r.lon); if (!s) return;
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
  async function loadStats() {
    if (backend !== 'supabase') return;
    const [{ data, error }, names] = await Promise.all([
      sb.rpc('site_stats'),
      AT_KEY ? sb.rpc('site_names', { p_country: 'AT' }).then((r) => r.data || [], () => []) : Promise.resolve([]),
    ]);
    if (error) { toast('Bewertungen konnten nicht geladen werden.', 4000); return; }
    names.forEach((r) => atNames.set(r.site_key, r.site_name));
    applyStats(data);
  }
  async function loadMine() {
    if (backend !== 'supabase') return;
    if (!user) { applyMine([]); return; }
    const { data, error } = await sb.from('ratings').select('site_key,status,note,updated_at,lat,lon');
    if (!error) applyMine(data);
  }
  let lastUserId = undefined;
  function setUser(u) {
    const id = u ? u.id : null;
    user = u;
    if (u) loginSent = null;
    renderAcct();
    if (id === lastUserId) return;
    lastUserId = id;
    loadMine();
    if (detail) { notesCache.delete(detail.statKey || detail.key); renderDetail(); loadNotes(detail); }
  }
  // Anmeldung per E-Mail-Link
  let loginSent = null, loginBusy = false;
  async function sendLogin(email) {
    email = (email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Bitte eine gültige E-Mail-Adresse eingeben.'); return; }
    if (loginBusy) return;
    loginBusy = true;
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    loginBusy = false;
    if (error) {
      const m = /(\d+)\s*second/i.exec(error.message || '');
      toast(m ? 'Bitte warte noch ' + m[1] + ' Sekunden, dann kannst du eine neue Mail anfordern.'
        : 'Anmelde-Mail konnte nicht verschickt werden: ' + error.message, 6000);
      return;
    }
    const again = !!(loginSent && loginSent.email === email);
    loginSent = { email, at: Date.now() };
    rerenderLogin();
    if (again) toast('Neue Mail ist unterwegs – ab jetzt gilt nur noch deren Code.', 5000);
  }
  // „Erneut senden“ erst nach einer Minute freigeben (Supabase lässt pro Adresse nur eine Mail je Minute zu)
  const RESEND_WAIT = 60000;
  function updateResend() {
    document.querySelectorAll('[data-resend]').forEach((b) => {
      const left = loginSent ? Math.ceil((loginSent.at + RESEND_WAIT - Date.now()) / 1000) : 0;
      b.disabled = left > 0;
      b.textContent = left > 0 ? 'Erneut senden (in ' + left + ' s)' : 'Erneut senden';
    });
  }
  setInterval(updateResend, 1000);
  // Alternativ zum Link: Code aus der Mail eintippen (hilft, wenn Werbeblocker die Link-Weiterleitung des Mailversands sperren
  // oder die Mail auf einem anderen Gerät gelesen wird)
  async function verifyLogin(code) {
    code = (code || '').replace(/\D/g, '');
    if (!loginSent) return;
    if (!/^\d{6,10}$/.test(code)) { toast('Bitte den Code aus der E-Mail eingeben (nur Ziffern).'); return; }
    if (loginBusy) return;
    loginBusy = true;
    const { error } = await sb.auth.verifyOtp({ email: loginSent.email, token: code, type: 'email' });
    loginBusy = false;
    if (error) { toast('Der Code passt nicht oder ist abgelaufen. Nimm den Code aus der neuesten Mail – oder fordere eine neue an.', 7000); return; }
    toast('Angemeldet');
  }
  function loginHtml(p, intro) {
    if (loginSent) {
      return '<div class="sent"><b>Mail verschickt an ' + esc(loginSent.email) + '.</b><br>' +
        'Tippe auf den Link in der Mail – oder gib hier den Code aus der Mail ein:' +
        '<div class="login"><input id="' + p + 'code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="Code aus der Mail"><button class="btn" id="' + p + 'verify">Anmelden</button></div>' +
        '<div class="loginhint">Die Mail kann <b>ein paar Minuten</b> brauchen. Bitte nicht mehrfach anfordern: Mit jeder neuen Mail wird der Code der vorherigen ungültig – es gilt immer nur der Code aus der <b>neuesten</b> Mail.</div>' +
        '<div style="margin-top:8px">Nichts angekommen? Schau bitte auch im <b>Spam- oder Werbung-Ordner</b> nach. ' +
        'Falls sie dort liegt, markiere sie als „kein Spam“, dann kommen die nächsten Mails sicher an.' +
        '</div><div class="act"><button class="btn ghost" data-resend id="' + p + 'resend">Erneut senden</button><button class="btn link" id="' + p + 'other">Andere Adresse</button></div></div>';
    }
    return (intro ? '<div class="note" style="margin-top:0">' + intro + '</div>' : '') +
      '<div class="login"><input id="' + p + 'email" type="email" autocomplete="email" placeholder="E-Mail-Adresse"><button class="btn" id="' + p + 'send">Anmelde-Mail senden</button></div>' +
      '<div class="note">Die Anmelde-Mail landet manchmal im Spam-Ordner – schau dort nach, falls sie nicht im Posteingang ist.</div>';
  }
  function bindLogin(p) {
    const el = (id) => document.getElementById(p + id);
    const on = (id, fn) => { if (el(id)) el(id).addEventListener('click', fn); };
    on('send', () => sendLogin(el('email').value));
    on('resend', () => sendLogin(loginSent && loginSent.email));
    on('verify', () => verifyLogin(el('code').value));
    if (el('code')) el('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); verifyLogin(el('code').value); } });
    on('other', () => { loginSent = null; rerenderLogin(); });
    if (el('email')) el('email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendLogin(el('email').value); } });
  }
  function rerenderLogin() { renderAcct(); if (detail) renderDetail(); updateResend(); }
  async function logout() { if (sb) await sb.auth.signOut(); toast('Abgemeldet'); }

  // backend: demo (nur dieser Browser)
  function demoStore(v) { return v === undefined ? (store('gl-demo-ratings') || {}) : store('gl-demo-ratings', v); }
  function loadDemo() {
    const all = demoStore();
    const rows = Object.keys(all).map((k) => Object.assign({ site_key: k }, all[k]));
    applyStats(rows.map((r) => ({ site_key: r.site_key, lat: r.lat, lon: r.lon, n_ja: r.status === 'ja' ? 1 : 0, n_eng: r.status === 'eng' ? 1 : 0, n_nein: r.status === 'nein' ? 1 : 0, n_ungeeignet: r.status === 'ungeeignet' ? 1 : 0, last_at: r.updated_at })));
    applyMine(rows);
  }

  async function loadNotes(s) {
    const key = s.statKey || s.key;
    if (backend !== 'supabase' || !s.st) return;
    const { data, error } = await sb.rpc('site_ratings', { p_site_key: key });
    if (error) return;
    notesCache.set(key, data || []);
    if (detail === s) renderDetail();
  }

  async function saveRating() {
    const s = detail; if (!s || saving) return;
    const note = ($('#note') ? $('#note').value : '').trim().slice(0, 300);
    if (!pending) { toast('Wähle zuerst eine Bewertung.'); return; }
    const key = s.mine ? s.mine.key : s.key;
    if (s.mine && s.mine.status === pending && s.mine.note === note) { toast('Keine Änderung.'); return; }
    saving = true; renderDetail();
    try {
      if (backend === 'supabase') {
        if (!user) throw new Error('nicht angemeldet');
        const row = { site_key: key, country: s.cc, lat: s.lat, lon: s.lon, status: pending, note, site_name: (s.name || s.op).slice(0, 120), user_id: user.id };
        const { error } = await sb.from('ratings').upsert(row, { onConflict: 'site_key,user_id' });
        if (error) throw error;
        notesCache.delete(s.statKey || s.key);
        await Promise.all([loadMine(), loadStats()]);
        loadNotes(s);
      } else {
        const all = demoStore();
        all[key] = { lat: s.lat, lon: s.lon, status: pending, note, updated_at: new Date().toISOString() };
        demoStore(all); loadDemo();
      }
      toast('Gespeichert – danke!');
    } catch (e) {
      toast('Speichern fehlgeschlagen: ' + (e && e.message ? e.message : 'unbekannter Fehler'), 5000);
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
        notesCache.delete(s.statKey || s.key);
        await Promise.all([loadMine(), loadStats()]);
        loadNotes(s);
      } else {
        const all = demoStore(); delete all[s.mine.key]; demoStore(all); loadDemo();
      }
      pending = null; toast('Bewertung gelöscht');
    } catch (e) { toast('Löschen fehlgeschlagen.'); }
    saving = false; if (detail === s) renderDetail();
  }
  async function sendReport(reason) {
    const s = detail; if (!s || backend !== 'supabase' || !user) return;
    const { error } = await sb.from('reports').insert({ site_key: s.statKey || s.key, reason: (reason || '').slice(0, 500) });
    toast(error ? 'Meldung konnte nicht gesendet werden.' : 'Danke, die Meldung ist eingegangen.');
  }

  // ---------- prices ----------
  function bestPrice(s) {
    if (s.at) return s.at.pmin;  // Österreich: Preis laut E-Control-Verzeichnis (Euro je kWh)
    const p = s.price, c = [];
    if (s.afir && s.afir.tag != null) c.push(s.afir.tag); else if (p && p.adhoc) c.push(p.adhoc[0]);
    if (!p) return c.length ? c[0] : null;
    if (p.app) c.push(p.app[0]);
    if (F.adac && s.adac != null) c.push(s.adac);
    if (F.motion && s.motion != null) c.push(s.motion);
    if (F.enbwm && s.enbwm != null) c.push(s.enbwm);
    return c.length ? Math.min.apply(null, c) : null;
  }
  const priceShort = (s) => { const b = bestPrice(s); return b == null ? 'Preis ?' : 'ab ' + fmtEur(b); };


  // ---------- Österreich: live aus dem Ladestellenverzeichnis der E-Control ----------
  // Nutzungsbedingungen der E-Control-API (admin.ladestellen.at/#/api/terms-of-use):
  // nur live im Browser abfragen (keine Datei, keine Weitergabe), Werte unverändert anzeigen,
  // „Datenquelle: E-Control“ + Logo-Link + Haftungsausschluss direkt bei den Daten,
  // insgesamt höchstens 2.500 Abfragen pro Stunde. Die Daten bleiben nur im Speicher dieser Seite.
  const AT_KEY = CFG.econtrolKey || store('gl-ec-key-test') || '';
  const AT_BOX = { w: 9.53, s: 46.37, e: 17.17, n: 49.03 };
  const AT_DISCLAIMER = 'Die Dateneingaben der angegebenen Standorte und Informationen werden ausschließlich durch die Betreiber der Ladepunkte direkt und selbst vorgenommen. Diese Betreiber haben die Möglichkeit, die Informationen tagesaktuell zu halten. Für die Richtigkeit, Vollständigkeit und Aktualität der von den Betreibern selbst vorgenommenen Angaben kann keine Haftung übernommen werden. Für Schäden, die sich aus fehlerhaften Inhalten oder Handlungen ergeben, welche im Vertrauen auf die Richtigkeit des Inhaltes gemacht wurden, übernimmt die E-Control keine Haftung';
  const AT_SRC = '<div class="ecsrc"><a href="https://www.e-control.at" target="_blank" rel="noopener"><img src="icons/e-control.jpg" alt="E-Control" width="120" height="44"></a>' +
    '<div><b>Datenquelle: E-Control</b> (Ladestellenverzeichnis, live abgefragt).<br>„' + AT_DISCLAIMER + '“</div></div>';
  const WD = { MONDAY: 'Mo', TUESDAY: 'Di', WEDNESDAY: 'Mi', THURSDAY: 'Do', FRIDAY: 'Fr', SATURDAY: 'Sa', SUNDAY: 'So' };
  const atQueries = [], atById = new Map(), atNames = new Map();
  // Bewertete Stationen in Österreich sind immer sichtbar: Punkt aus unseren eigenen Daten
  // (Ort und Name aus der Bewertung). Die Stationsdaten der E-Control kommen erst beim Antippen
  // oder Hineinzoomen dazu und ersetzen dann den Platzhalter.
  function atPlaceholder(r) {
    if (!AT_KEY || typeof r.lat !== 'number' || typeof r.lon !== 'number') return null;
    const s = {
      i: sites.length, cc: 'AT', lat: r.lat, lon: r.lon, op: '', name: atNames.get(r.site_key) || 'Bewertete Station',
      addr: '', extra: '', kw: 0, n: 0, ccs: false, cha: false, mcs: false, term: false, h24: false, truck: false, rest: false, tnear: false,
      hours: '', since: '', mw: null, A: {}, price: null, adac: null, motion: null, enbwm: null, st: null, statKey: null, mine: null,
      atPh: true, key: r.site_key, city: 'Österreich',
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
  const atMwLoad = () => atMw || (atMw = fetch('data/AT/autobahn.json?v=' + (window.GL_VERSION || '')).then((r) => r.json()).then((d) => d.linien).catch(() => []));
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
      since: '', mw: null, A: {}, price: null, adac: null, motion: null, enbwm: null, st: null, statKey: null, mine: null,
      at: { id, raw: st, pmin: pr.length ? Math.min.apply(null, pr) / 100 : null },
    };
    [s.mw, s.atE] = atMwDist(mwLines || [], s.lat, s.lon);
    s.key = keyOf('AT', s.lat, s.lon);
    const ph = siteByKey.get(s.key);
    if (ph && ph.atPh) {  // Platzhalter einer bewerteten Station durch die echten Daten ersetzen
      const keep = { i: ph.i, st: ph.st, statKey: ph.statKey, mine: ph.mine, lat: ph.lat, lon: ph.lon };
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
  async function atFetch(lat, lon, force) {
    const cap = force ? 50 : Math.max(50, F.minKw);
    if (!AT_KEY || atBusy || (!force && atCovered(lat, lon, cap))) return false;
    const now = Date.now();
    atLog = atLog.filter((t) => now - t < 600000);
    if (atLog.length >= 30) return false;  // höchstens 30 Abfragen je 10 Minuten und Browser
    atBusy = true; atLog.push(now);
    // Anonymer Zähler (Meldepflicht an die E-Control): nur Tag + Anzahl, nichts Personenbezogenes
    if (sb) sb.rpc('count_api_call', { p_kind: 'ecat_search' }).then(() => {}, () => {});
    try {
      const url = 'https://api.e-control.at/charge/1.0/search?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) + '&capacity=' + cap;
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
        toast('Österreich: ' + (mine.length - shown) + ' von ' + mine.length + ' Ladern sind durch deine Filter ausgeblendet' + (F.maxPrice != null ? ' – meist durch den Preisfilter (bis ' + String(F.maxPrice.toFixed(2)).replace('.', ',') + ' €).' : '.'), 6000);
      }
      return true;
    } catch (e) {
      if (!atErr) { atErr = true; toast('Österreich: Das Ladestellenverzeichnis der E-Control ist gerade nicht erreichbar.', 5000); }
      return false;
    } finally { atBusy = false; }
  }
  function atLoad() {
    if (!AT_KEY || !mapReady) return;
    const c = map.getCenter();
    if (map.getZoom() < 7) {
      if (!atZoomHint && inAT(c.lat, c.lng) && map.getZoom() >= 5.5) { atZoomHint = true; toast('Österreich: Zoome etwas hinein, dann werden die Schnelllader geladen.', 5000); }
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
      const t = [['maxVehicleLength', 'Länge', ' m'], ['maxVehicleWidth', 'Breite', ' m'], ['maxVehicleHeight', 'Höhe', ' m'], ['maxVehicleWeight', 'Gewicht', ' t']]
        .filter(([k]) => p[k] != null).map(([k, l, u]) => 'max. ' + l + ' ' + String(p[k]).replace('.', ',') + u).join(', ');
      if (t) m.set(t, (m.get(t) || 0) + 1);
    });
    return [...m].map(([t, n]) => t + (m.size > 1 || n < dc.length ? ' (' + n + ' von ' + dc.length + ' Ladepunkten)' : ''));
  }
  function atPoints(s) {
    const st = s.at.raw;
    const dc = (st.points || []).filter((p) => (p.electricityType || []).includes('DC'));
    const STAT = { AVAILABLE: 'frei', CHARGING: 'belegt', OCCUPIED: 'belegt', RESERVED: 'reserviert', OUT_OF_ORDER: 'außer Betrieb', INOPERATIVE: 'außer Betrieb', BLOCKED: 'blockiert', PLANNED: 'geplant', REMOVED: 'entfernt', UNKNOWN: 'unbekannt' };
    const ct = (x) => (x == null ? '–' : String(x).replace('.', ',') + ' ct');
    const rows = dc.map((p) => '<tr><td>' + esc(p.evseId || '') + '<br><small>' + esc((p.connectorType || []).map((c) => c.description || c.key).join(', ')) + '</small></td>' +
      '<td>' + esc(String(p.capacityKw).replace('.', ',')) + ' kW</td>' +
      '<td>' + (p.freeOfCharge ? 'kostenlos' : ct(p.priceCentKwh) + '/kWh' + (p.priceCentMin ? '<br>' + ct(p.priceCentMin) + '/min' : '') + (p.startFeeCent ? '<br>Start ' + ct(p.startFeeCent) : '') +
        (p.blockingFeeCentMin ? '<br><small>Blockiergebühr ' + ct(p.blockingFeeCentMin) + '/min ab Min. ' + esc(String(p.blockingFeeFromMinute == null ? '?' : p.blockingFeeFromMinute)) + '</small>' : '')) + '</td>' +
      '<td>' + esc(STAT[p.status] || p.status || '–') + '</td></tr>').join('');
    const lim = atLimits(dc);
    const free = dc.filter((p) => p.status === 'AVAILABLE').length;
    return '<div class="sec price"><h4>Ladepunkte und Preise <span class="pbest">' + free + ' von ' + dc.length + ' frei</span></h4>' +
      '<table class="attab"><tr><th>Ladepunkt</th><th>Leistung</th><th>Preis</th><th>Status</th></tr>' + rows + '</table>' +
      (lim.length ? '<div class="note"><b>Fahrzeugbeschränkung laut Betreiber:</b> ' + esc(lim.join(' · ')) + '</div>' : '') +
      (st.priceUrl ? '<div class="note"><a href="' + esc(st.priceUrl) + '" target="_blank" rel="noopener">Preise beim Betreiber</a></div>' : '') +
      '<div class="note">Status und Preise kommen live aus dem Verzeichnis. Verbindlich ist der Preis, der vor dem Start an der Säule oder in der App angezeigt wird.</div></div>';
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
      if (bp == null) { if (F.hideUnknown) return false; } else if (bp > F.maxPrice + 1e-9) return false;
    }
    if (hidden().has(effStatus(s) || 'open')) return false;
    if (route && s.A[route.a] === undefined) return false;
    return true;
  }
  const filterActive = () => Object.keys(DEFAULTS).some((k) => F[k] !== DEFAULTS[k]);
  const colorKey = (s) => (isTruckOnly(s) ? 'truck' : (effStatus(s) || 'open'));
  const colorOf = (s) => COLORS[colorKey(s)];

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
    if (!style) { hasGlyphs = false; style = FALLBACK_STYLE; toast('Die Hintergrundkarte konnte nicht geladen werden – die Ladestationen werden trotzdem angezeigt.', 5000); }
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
    await new Promise((res) => { if (map.loaded()) res(); else map.once('load', res); });
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': '#1f4fa3', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 4, 10, 8], 'line-opacity': 0.45 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addSource('sites', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'sites-c', type: 'circle', source: 'sites',
      layout: { 'circle-sort-key': ['get', 'o'] },
      paint: {
        'circle-color': ['match', ['get', 'c'], 'ja', COLORS.ja, 'eng', COLORS.eng, 'nein', COLORS.nein, 'ungeeignet', COLORS.ungeeignet, 'truck', COLORS.truck, COLORS.open],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['==', ['get', 'r'], 1], 3.4, 1.8], 7, ['case', ['==', ['get', 'r'], 1], 5, 3.4], 10, ['case', ['==', ['get', 'r'], 1], 8, 6], 14, ['case', ['==', ['get', 'r'], 1], 11, 9]],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 1.5],
      },
    });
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
        properties: { i: s.i, c: colorKey(s), r: s.st ? 1 : 0, o: DRAW_ORDER[colorKey(s)] || 0, n: s.name || s.op },
      })),
    });
    map.getSource('sel').setData({ type: 'FeatureCollection', features: detail ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [detail.lon, detail.lat] }, properties: {} }] : [] });
  }
  function refreshAll() {
    redrawMarkers();
    if (detail) renderDetail(); else renderList();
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

  const srcLink = (x) => x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.quelle || 'Quelle') + '</a>' : esc(x.quelle || '');
  const legalHtml = '<div class="legal"><a href="/autobahn/">Autobahnen</a> · <a href="/betreiber/">Betreiber</a> · <a href="/ratgeber/">Ratgeber</a> · <a href="impressum.html">Impressum</a> · <a href="datenschutz.html">Datenschutz</a><div class="nofuss"><i>♥</i> Kein Tracking, keine Werbung, kein Cookie-Banner <i>♥</i></div></div>';
  function rowHtml(s, extra) {
    const st = statusOf(s);
    const sub = [];
    if (!route && s.mw != null && s.mw <= 3) sub.push(fmtKm(s.mw) + ' zur Autobahn');
    if (st) { const n = nRatings(s.st); sub.push(STATUS_TXT[st] + (n > 1 ? ' (' + n + ' Bewertungen)' : '')); }
    else if (opTrailer(s)) sub.push('Durchfahrt laut Betreiber');
    if (s.truck) sub.push(s.pkwOk ? 'Lkw-Ladepark, auch für Pkw mit Anhänger' : 'Lkw-Ladepark');
    if (s.term) sub.push('Kartenterminal');
    if (s.rest) sub.push('Autohof/Rastanlage');
    return '<button class="row" data-i="' + s.i + '">' +
      '<span class="dot" style="background:' + colorOf(s) + '"></span>' +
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
    const head = $('#sheethead'), body = $('#body');
    if (!mapReady) { head.innerHTML = '<h2>Schnelllader</h2>'; body.innerHTML = '<div class="empty">Karte wird geladen …</div>'; return; }
    const z = map.getZoom(), b = map.getBounds(), c = map.getCenter();
    const inView = sites.filter((s) => passes(s) && b.contains([s.lon, s.lat]));
    head.innerHTML = '<h2>Schnelllader</h2><span class="sub">' + inView.length.toLocaleString('de-DE') + ' im Ausschnitt' + (backend === 'demo' ? ' · Demo-Modus' : '') + '</span>';
    if (z < 8 && inView.length > 150) {
      body.innerHTML = hereBtn + '<div class="empty">Suche oben einen <b>Ort</b> oder eine <b>Autobahn</b> (z. B. „A9“), nutze die Standort-Taste oder zoome in die Karte.<br><br>' +
        'Tippe einen Standort an, prüfe ihn per Luftbild und bewerte ihn: <b>Durchfahrt</b>, <b>nur wenn wenig los</b>, <b>abkoppeln</b> oder <b>ungeeignet</b>. ' +
        'Bisher bewertet: <b>' + ratedSites.size.toLocaleString('de-DE') + '</b> Standort' + (ratedSites.size === 1 ? '' : 'e') + (mineSites.size ? ', davon <b>' + mineSites.size + '</b> von dir' : '') + '.</div>' + legalHtml;
      return;
    }
    inView.forEach((s) => { s._d = dist(c.lat, c.lng, s.lat, s.lon); });
    inView.sort((a, b2) => a._d - b2._d);
    const shown = inView.slice(0, 120);
    body.innerHTML = hereBtn + (shown.length ? shown.map((s) => rowHtml(s)).join('') +
      (inView.length > shown.length ? '<div class="empty">Die ' + shown.length + ' nächsten zur Kartenmitte. Zoome hinein für mehr.</div>' : '')
      : '<div class="empty">Keine Schnelllader mit diesen Filtern im Ausschnitt.</div>') + legalHtml;
    bindRows();
  }
  // ---------- Schnell-Bewerten vor Ort ----------
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#here')) iAmHere(); });
  function renderNearPick() {
    $('#sheethead').innerHTML = '<button class="backbtn" id="back">‹ Liste</button><h2>Welcher Lader?</h2>';
    $('#back').addEventListener('click', () => { nearPick = null; renderList(); });
    $('#body').innerHTML = nearPick.map(([x, d]) => rowHtml(x, Math.round(d * 1000) + ' m entfernt')).join('');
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
    ? 'Der Standort ist gesperrt. Die App nutzt dafür Chrome: Gib ihn frei unter Chrome → Einstellungen → Website-Einstellungen → Standort (gespann-lader.de erlauben) und prüfe, ob Chrome in den Android-Einstellungen den Standort nutzen darf.'
    : 'Der Standort ist für diese Seite gesperrt. Gib ihn in den Website-Einstellungen deines Browsers frei (meist über das Schloss-Symbol neben der Adresse).';
  function iAmHere() {
    if (!navigator.geolocation) { toast('Der Standort ist auf diesem Gerät nicht verfügbar. Tippe den Lader einfach auf der Karte an.'); return; }
    toast('Standort wird bestimmt …', 22000);
    getPos(async (p) => {
      // Der Standort bleibt auf dem Gerät: Er wird nur hier verwendet, nicht gespeichert und nicht übertragen.
      // (In Österreich geht er auf etwa 1 km gerundet als Suchpunkt an das Ladestellenverzeichnis der E-Control.)
      const la = p.coords.latitude, lo = p.coords.longitude;
      if (inAT(la, lo)) await atFetch(Math.round(la * 100) / 100, Math.round(lo * 100) / 100);
      const r = Math.min(1, Math.max(0.3, (p.coords.accuracy || 0) / 1000 + 0.15));
      const near = sites.filter((x) => !isTruckOnly(x)).map((x) => [x, dist(la, lo, x.lat, x.lon)])
        .filter((x) => x[1] <= r).sort((a, b) => a[1] - b[1]).slice(0, 8);
      if (mapReady) map.easeTo({ center: [lo, la], zoom: Math.max(map.getZoom(), 15) });
      if (!near.length) { toast('Im Umkreis von ' + Math.round(r * 1000) + ' m ist kein Schnelllader bekannt.'); return; }
      toast(near.length === 1 ? 'Gefunden: ' + (near[0][0].name || near[0][0].op) : near.length + ' Lader in der Nähe – welcher ist es?', 3000);
      if (near.length === 1) { openForRating(near[0][0]); return; }
      detail = null; nearPick = near; if (sheetSize() === 'small') setSheet('mid');
      renderNearPick();
    }, (err) => {
      toast(err.code === 1 ? LOC_HELP + ' Oder tippe den Lader einfach auf der Karte an.' : 'Der Standort ließ sich gerade nicht bestimmen. Ist die Standortermittlung (GPS) am Gerät eingeschaltet? Versuch es gleich noch einmal.', 7000);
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
    if (o === 'ns') return dir > 0 ? 'Süd → Nord' : 'Nord → Süd';
    return dir > 0 ? 'West → Ost' : 'Ost → West';
  }
  function renderRoute() {
    const head = $('#sheethead'), body = $('#body');
    const list = sites.filter(passes).sort((a, b) => (a.A[route.a] - b.A[route.a]) * route.dir);
    head.innerHTML = '<h2><span class="shield">' + esc(route.a) + '</span></h2><span class="sub">' + list.length + ' Schnelllader ≤ 3 km · ' + dirLabel(route.a, route.dir) + '</span>';
    $('#rcdir').textContent = dirLabel(route.a, route.dir);
    if (!list.length) { body.innerHTML = '<div class="empty">Keine Schnelllader mit diesen Filtern entlang der ' + esc(route.a) + '.</div>' + legalHtml; return; }
    let prev = null;
    body.innerHTML = list.map((s) => {
      const gk = prev == null ? 0 : Math.round(Math.abs(s.A[route.a] - prev));
      prev = s.A[route.a];
      const off = s.mw != null ? fmtKm(s.mw) + ' von der Autobahn' : '';
      return rowHtml(s, esc([gk >= 1 ? '+' + gk + ' km' : '', off].filter(Boolean).join(' · ')));
    }).join('') + '<div class="empty">Abstände ungefähr, entlang der Autobahnachse gemessen.</div>' + legalHtml;
    bindRows();
  }
  function startRoute(a) {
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
      history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
    } catch (e) { /* egal */ }
  }
  // Station teilen (z. B. in WhatsApp-Gruppen): Link öffnet die Karte direkt bei dieser Station
  const shareUrl = (s) => 'https://gespann-lader.de/#s=' + s.key;
  function shareText(s) {
    const st = statusOf(s);
    const what = st ? STATUS_TXT[st] + (nRatings(s.st) > 1 ? ' (' + nRatings(s.st) + ' Bewertungen)' : '') : opTrailer(s) ? 'Durchfahrt laut Betreiber' : 'noch nicht bewertet – warst du schon da?';
    return 'Mit Anhänger laden: ' + (s.name || s.op) + (s.city && !s.atPh ? ', ' + s.city : '') + ' – ' + what;
  }
  function applyHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
    if (!h || /access_token|error/.test(h)) return;
    const am = /^a\s*(\d{1,3})$/i.exec(h);
    if (am && AS.has('A' + am[1])) { q.value = 'A' + am[1]; startRoute('A' + am[1]); return; }
    if (h === 'hier') { setTimeout(iAmHere, 300); return; }
    const om = /^op=(.{2,40})$/.exec(h);  // z. B. #op=Tesla von den Betreiberseiten
    if (om) { F.op = om[1].trim(); $('#fop').value = F.op; filterChanged(); toast('Filter: Betreiber enthält „' + F.op + '“'); return; }
    const sm = /^s=([A-Z]{2}-[-0-9.]+_[-0-9.]+)$/.exec(h);
    if (sm && siteByKey.has(sm[1])) {
      openDetail(siteByKey.get(sm[1]), true);
    } else if (sm && /^AT-/.test(sm[1])) {  // geteilte Station in Österreich: erst bei der E-Control nachladen
      const [la, lo] = sm[1].slice(3).split('_').map(Number);
      atFetch(la, lo, true).then(() => { const x = siteByKey.get(sm[1]); if (x) openDetail(x, true); else if (mapReady) map.easeTo({ center: [lo, la], zoom: 14 }); });
    }
  }
  window.addEventListener('hashchange', applyHash);

  const ICON = {
    share: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>',
    sat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15l5-5 4 4 3-3 6 6"/></svg>',
    sv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="6" r="3"/><path d="M8 21l1-8h6l1 8M6 17c-2 .5-3 1.2-3 2 0 1.7 4 3 9 3s9-1.3 9-3c0-.8-1-1.5-3-2"/></svg>',
    nav: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>',
  };
  function priceHtml(s) {
    const p = s.price, a = s.afir && s.afir.tag != null ? s.afir : null;
    if (!p && a) {
      return '<div class="sec price"><h4>Preise <span class="pbest">ab ' + fmtEur(a.tag) + '</span></h4><table>' +
        afirRows(a).map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' + afirNote(a) + '</div>';
    }
    if (!p) return '<div class="sec price"><h4>Preis ohne Abo</h4><div class="note" style="margin-top:0">Für diesen Betreiber ist kein Preis hinterlegt. Verbindlich ist der Preis, der vor dem Start an der Säule oder in der App angezeigt wird.</div></div>';
    const rng = (r) => r[0] === r[1] ? fmtEur(r[0]) : fmtEur(r[0]) + ' – ' + fmtEur(r[1]);
    const rows = a ? afirRows(a) : [['Ad hoc (Karte/QR)', p.adhoc ? rng(p.adhoc) : 'unbekannt']];
    if (p.app) rows.push(['App ohne Grundgebühr' + (p.appName ? ' (' + p.appName + ')' : ''), rng(p.app)]);
    if (s.adac != null) rows.push(['ADAC e-Charge (Mitglieder)', fmtEur(s.adac) + (F.adac ? '' : ' – im Filter ausgeschaltet')]);
    if (s.motion != null) rows.push(['IONITY Motion (Abo 5,99 €/Monat)', 'ab ' + fmtEur(s.motion) + (F.motion ? '' : ' – im Filter ausgeschaltet')]);
    if (s.enbwm != null) rows.push(['EnBW Ladetarif M (Abo 5,99 €/Monat, ACV 3,99 €)', fmtEur(s.enbwm) + (F.enbwm ? '' : ' – im Filter ausgeschaltet')]);
    const b = bestPrice(s);
    return '<div class="sec price"><h4>Preise <span class="pbest' + (b != null && F.maxPrice != null && b > F.maxPrice ? ' over' : '') + '">' + (b != null ? 'ab ' + fmtEur(b) : '') + '</span></h4>' +
      '<table>' + rows.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' +
      (p.note ? '<div class="note" style="margin-top:6px">' + esc(p.note) + '</div>' : '') +
      (a ? afirNote(a) : '') +
      '<div class="note" style="margin-top:6px">' + (a ? 'Weitere Preise für ' : 'Betreiberpreis für ') + esc(p.label) + ', Schnellladen (DC). Quelle: ' + esc(p.src) + '. Verbindlich ist der Preis vor dem Ladestart.</div></div>';
  }
  function afirRows(a) {
    const rows = [['Ad hoc laut Betreiber', fmtEur(a.tag) + (a.nacht != null ? ' (nachts ab ' + fmtEur(a.nacht) + ')' : '')]];
    if (a.fee != null) rows.push(['Startgebühr je Ladevorgang', fmtEur(a.fee)]);
    if (a.block) rows.push(['Blockiergebühr', 'ab Minute ' + a.block[0] + ': ' + fmtEur(a.block[1]) + ' pro Minute']);
    return rows;
  }
  function afirNote(a) {
    return '<div class="note" style="margin-top:6px">Ad-hoc-Preis aus den AFIR-Daten von ' + esc(a.src.label) + ' (Mobilithek, ' + esc(a.src.lic) +
      '), Stand ' + esc(String(AFIR_STAND).split('-').reverse().join('.')) + '.</div>';
  }
  function communityHtml(s) {
    const st = s.st;
    if (!st) return '<div class="note" style="margin-top:0">Noch keine Bewertung. Sei die erste Person, die diesen Standort bewertet.</div>';
    const tally = '<div class="tally">' +
      (st.ja ? '<span class="ja">' + st.ja + '× Durchfahrt</span>' : '') +
      (st.eng ? '<span class="eng">' + st.eng + '× nur wenn wenig los</span>' : '') +
      (st.nein ? '<span class="nein">' + st.nein + '× abkoppeln</span>' : '') +
      (st.ungeeignet ? '<span class="ungeeignet">' + st.ungeeignet + '× ungeeignet</span>' : '') + '</div>';
    const notes = backend === 'demo'
      ? (s.mine && s.mine.note ? [{ status: s.mine.status, note: s.mine.note, updated_at: s.mine.t, is_mine: true }] : [])
      : (notesCache.get(s.statKey || s.key) || []).filter((r) => r.note);
    return tally + (notes.length ? '<ul class="notes">' + notes.slice(0, 10).map((r) =>
      '<li>' + esc(r.note) + '<small>' + esc(STATUS_TXT[r.status] || '') + ' · ' + fmtDate(r.updated_at) + (r.is_mine ? ' · deine Bewertung' : '') + '</small></li>').join('') + '</ul>' : '') +
      (st.last ? '<div class="note" style="margin-top:6px">Zuletzt bewertet am ' + fmtDate(st.last) + '.</div>' : '');
  }
  function rateFormHtml(s) {
    if (backend === 'supabase' && !user) {
      return loginHtml('l', 'Zum Bewerten kurz anmelden – ohne Passwort, du bekommst einen Link und einen Code per E-Mail.');
    }
    const dis = saving ? ' disabled' : '';
    const m = s.mine;
    return '<div class="rbtns">' +
      '<button data-s="ja"' + dis + '>Durchfahrt<br>möglich</button>' +
      '<button data-s="eng"' + dis + '>Nur wenn<br>wenig los</button>' +
      '<button data-s="nein"' + dis + '>Abkoppeln<br>nötig</button>' +
      '<button data-s="ungeeignet"' + dis + '>Ungeeignet<br>für Gespanne</button></div>' +
      '<ul class="rhelp">' +
      '<li><b>Durchfahrt möglich:</b> vorwärts rein und vorwärts raus, ohne andere Plätze zu blockieren – z. B. eigene Gespann-Plätze oder Säulen längs der Fahrspur.</li>' +
      '<li><b>Nur wenn wenig los:</b> klappt ohne Abkoppeln, belegt aber mehrere Plätze oder die Fahrgasse.</li>' +
      '<li><b>Abkoppeln nötig:</b> mit Anhänger kommt man nicht an die Säule, z. B. wegen Bordstein, enger Buchten oder zu kurzer Kabel. Den Anhänger kann man aber in der Nähe abstellen.</li>' +
      '<li><b>Ungeeignet für Gespanne:</b> auch Abkoppeln hilft kaum – kein Platz, um den Anhänger abzustellen, Parkhaus, Säule am Straßenrand oder zu enge Zufahrt.</li></ul>' +
      '<textarea class="n" id="note" maxlength="300" placeholder="Notiz, z. B. „Durchfahrt nur an Säule 3“ oder „Einfahrt zu eng“"' + dis + '>' + esc(m ? m.note : '') + '</textarea>' +
      '<div class="act"><button class="btn" id="save"' + dis + '>' + (m ? 'Bewertung ändern' : 'Speichern') + '</button>' +
      (m ? '<button class="btn ghost" id="del"' + dis + '>Löschen</button>' : '') +
      (backend === 'supabase' && s.st ? '<button class="btn link" id="rep">Falsche Angabe melden</button>' : '') +
      '<span class="meta">' + (m && m.t ? 'von dir am ' + fmtDate(m.t) : '') + '</span></div>' +
      '<div id="repbox" style="display:none"><textarea class="n" id="repreason" maxlength="500" placeholder="Was stimmt nicht?"></textarea><div class="act"><button class="btn ghost" id="repsend">Meldung senden</button></div></div>' +
      (backend === 'demo' ? '<div class="note">Demo-Modus: Es ist noch keine Datenbank verbunden. Deine Bewertung wird nur in diesem Browser gespeichert.</div>' : '');
  }
  function renderDetail() {
    const s = detail; if (!s) return;
    const head = $('#sheethead'), body = $('#body');
    const keepScroll = body.dataset.site === String(s.i) ? body.scrollTop : 0;
    const noteDraft = $('#note') && body.dataset.site === String(s.i) ? $('#note').value : null;
    head.innerHTML = '<button class="backbtn" id="back">‹ ' + (route ? esc(route.a) + '-Liste' : 'Liste') + '</button>';
    $('#back').addEventListener('click', closeDetail);
    setTimeout(() => {
      const b1 = $('#share'), b2 = $('#sharecopy');
      if (b1) b1.onclick = () => navigator.share({ title: 'Gespann-Lader', text: shareText(s), url: shareUrl(s) }).catch(() => {});
      if (b2) b2.onclick = () => { try { navigator.clipboard.writeText(shareText(s) + ' ' + shareUrl(s)).then(() => toast('Link kopiert – einfach in die Gruppe einfügen.')); } catch (e) { prompt('Link kopieren:', shareUrl(s)); } };
    }, 0);
    const chips = [];
    if (s.atPh && !s.atTried) { s.atTried = true; atFetch(s.lat, s.lon, true).then((ok) => { if (detail === s && s.atPh) { s.atNoData = true; renderDetail(); } }); }
    if (!s.atPh) chips.push('<span class="chip">bis ' + s.kw + ' kW</span>');
    if (!s.atPh) chips.push('<span class="chip">' + s.n + ' Ladepunkt' + (s.n === 1 ? '' : 'e') + '</span>');
    const plugs = [s.ccs && 'CCS', s.cha && 'CHAdeMO', s.mcs && 'MCS'].filter(Boolean).join(' · ');
    if (plugs) chips.push('<span class="chip">' + plugs + '</span>');
    if (s.term) chips.push('<span class="chip">Kartenterminal</span>');
    if (!s.atPh) chips.push('<span class="chip">' + (s.h24 ? '24/7' : esc(s.hours || 'Öffnungszeiten unbekannt')) + '</span>');
    Object.keys(s.A).sort((a, b) => +a.slice(1) - +b.slice(1)).forEach((a) => chips.push('<span class="chip mwc">' + esc(a) + '</span>'));
    if (s.mw != null) chips.push('<span class="chip mwc">' + fmtKm(s.mw) + ' zur Autobahn' + (s.atE && s.mw <= 3 ? ' (' + esc(s.atE) + ')' : '') + '</span>');
    if (s.rest) chips.push('<span class="chip hint">Autohof / Rastanlage</span>');
    if (s.tnear) chips.push('<span class="chip hint">Lkw-Ladepark nebenan</span>');
    if (s.at) atLimits((s.at.raw.points || []).filter((p) => (p.electricityType || []).includes('DC'))).forEach((t) => chips.push('<span class="chip hint">' + esc(t) + '</span>'));
    if (s.since) chips.push('<span class="chip">seit ' + esc(s.since.slice(0, 7).split('-').reverse().join('/')) + '</span>');
    const ll = s.lat + ',' + s.lon;
    const links = [
      ['https://www.google.com/maps/@?api=1&map_action=map&center=' + ll + '&zoom=19&basemap=satellite', ICON.sat, 'Luftbild Google'],
      ['https://maps.apple.com/?ll=' + ll + '&z=19&t=k', ICON.sat, 'Luftbild Apple'],
      ['https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + ll, ICON.sv, 'Street View'],
      ['https://www.google.com/maps/dir/?api=1&destination=' + ll + '&travelmode=driving', ICON.nav, 'Navi Google'],
      ['https://maps.apple.com/?daddr=' + ll + '&dirflg=d', ICON.nav, 'Navi Apple'],
    ].map(([h, ic, t]) => '<a href="' + h + '" target="_blank" rel="noopener">' + ic + '<span>' + t + '</span></a>').join('');
    body.innerHTML = '<div class="det">' +
      '<h3>' + esc(s.name || s.op) + '</h3>' +
      (s.name ? '<div class="op">' + esc(s.op) + '</div>' : '') +
      '<div class="addr">' + esc(s.addr) + '</div>' +
      (s.extra ? '<div class="extra">' + esc(s.extra) + '</div>' : '') +
      (s.pkwOk ? '<div class="note pkwok"><b>Lkw-Ladepark, auch für Pkw mit Anhänger.</b> ' + esc(s.pkwOk.hinweis || '') +
        ' Quelle: ' + srcLink(s.pkwOk) + '.' + (s.st ? '' : ' Bewertet hat ihn mit Gespann noch niemand – wer dort war, bitte unten eintragen.') + '</div>'
        : s.truck ? '<div class="warn"><b>Lkw-Ladepark.</b> Pkw-Ladekarten funktionieren hier meist nicht.</div>' : '') +
      '<div class="chips">' + chips.join('') + '</div>' +
      '<div class="links">' + links + '</div>' +
      '<div class="sharebar">' + (navigator.share ? '<button type="button" class="sharebtn" id="share">' + ICON.share + ' Station teilen</button>'
        : '<a class="sharebtn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(shareText(s) + '\n' + shareUrl(s)) + '">' + ICON.share + ' Per WhatsApp teilen</a><button type="button" class="sharebtn alt" id="sharecopy">Link kopieren</button>') + '</div>' +
      '<div class="sec"><h4>Mit Gespann – Bewertungen</h4>' + communityHtml(s) +
      (s.opInfo ? '<div class="note opok"><b>Durchfahrt laut Betreiber.</b> ' + esc(s.opInfo.hinweis || '') + ' Quelle: ' + srcLink(s.opInfo) + '. ' +
        (statusOf(s) ? 'Die Farbe richtet sich nach den Bewertungen.' : 'Noch von niemandem aus der Community bestätigt.') + '</div>'
        : opTrailer(s) ? '<div class="note opok">Laut ' + esc(s.afir.src.label) + ' für Pkw mit Anhänger geeignet' +
        (s.afir.len ? ' (Stellplatzlänge ' + String(s.afir.len).replace('.', ',') + ' m)' : '') +
        '. Angabe des Betreibers aus den AFIR-Daten – ' + (statusOf(s) ? 'die Farbe richtet sich nach den Bewertungen.' : 'noch von niemandem bestätigt.') + '</div>' : '') + '</div>' +
      '<div class="sec"><h4>' + (s.mine ? 'Deine Bewertung' : 'Selbst bewerten') + '</h4>' + rateFormHtml(s) + '</div>' +
      (s.atPh ? '<div class="note">' + (s.atNoData ? 'Zu dieser Station liefert das Ladestellenverzeichnis der E-Control gerade keine Daten.' : 'Stationsdaten werden beim Ladestellenverzeichnis der E-Control abgefragt …') + '</div>' : s.at ? atPoints(s) : priceHtml(s)) +
      (s.cc === 'AT' ? AT_SRC + '<div class="note">' : '<div class="note">Stationsdaten laut Ladesäulenregister der Bundesnetzagentur, Stand ' + esc((STAND[s.cc] || '').split('-').reverse().join('.')) + '. ') +
      'Ob man mit Anhänger durchfahren kann, melden die Betreiber bisher kaum – die Bewertungen stammen von Nutzerinnen und Nutzern.</div></div>' + legalHtml;
    body.dataset.site = String(s.i);
    body.scrollTop = keepScroll;
    if (noteDraft != null && $('#note')) $('#note').value = noteDraft;
    body.querySelectorAll('.rbtns button').forEach((b) => {
      b.classList.toggle('on', b.dataset.s === pending);
      b.addEventListener('click', () => {
        pending = b.dataset.s;
        body.querySelectorAll('.rbtns button').forEach((x) => x.classList.toggle('on', x.dataset.s === pending));
      });
    });
    const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };
    on('save', saveRating);
    on('del', deleteRating);
    bindLogin('l');
    on('rep', () => { $('#repbox').style.display = 'block'; });
    on('repsend', () => { sendReport($('#repreason').value); $('#repbox').style.display = 'none'; });
  }

  // ---------- account ----------
  function renderAcct() {
    const el = $('#acct'); if (!el) return;
    $('#ibadge').style.display = (backend === 'supabase' && user) ? 'block' : 'none';
    if (backend === 'demo') {
      el.innerHTML = '<b>Demo-Modus.</b> Es ist noch keine Datenbank verbunden (siehe <code>config.js</code>). Bewertungen werden nur in diesem Browser gespeichert.';
      return;
    }
    if (!user) {
      el.innerHTML = '<b>Nicht angemeldet.</b> Zum Bewerten mit E-Mail anmelden – ohne Passwort, du bekommst einen Link und einen Code.' + loginHtml('a', '');
      bindLogin('a');
      return;
    }
    el.innerHTML = 'Angemeldet als <b>' + esc(user.email || '') + '</b><br>Deine Bewertungen: <b>' + mineSites.size + '</b>' +
      '<div class="act"><button class="btn ghost" id="alogout">Abmelden</button></div>';
    $('#alogout').addEventListener('click', logout);
  }

  // ---------- search ----------
  const q = $('#q'), sugg = $('#sugg');
  let suggItems = [];
  function renderSugg() {
    const v = q.value.trim();
    $('#qclear').style.display = v ? 'block' : 'none';
    if (!v) { sugg.style.display = 'none'; return; }
    const items = [];
    const am = v.match(/^a\s*(\d{1,3})$/i);
    if (am) {
      const pre = 'A' + am[1];
      [...AS].filter((a) => a === pre || a.startsWith(pre)).sort((a, b) => (a === pre ? -1 : 0) - (b === pre ? -1 : 0) || +a.slice(1) - +b.slice(1)).slice(0, 5)
        .forEach((a) => items.push({ type: 'a', a, html: '<span class="shield">' + a + '</span> Schnelllader entlang der ' + a }));
    }
    const nv = norm(v);
    if (nv.length >= 2) {
      const starts = [], contains = [];
      for (const p of places) {
        const n = norm(p[0]);
        if (n.startsWith(nv)) starts.push(p); else if (nv.length >= 3 && n.includes(nv)) contains.push(p);
        if (starts.length >= 8) break;
      }
      starts.concat(contains).slice(0, 8 - Math.min(items.length, 3)).forEach((p) =>
        items.push({ type: 'p', p, html: esc(p[0]) + '<span class="k">' + esc(p[1] || p[5]) + '</span>' }));
    }
    suggItems = items;
    if (!items.length) { sugg.innerHTML = '<button disabled>Nichts gefunden</button>'; sugg.style.display = 'block'; return; }
    sugg.innerHTML = items.map((it, i) => '<button data-k="' + i + '">' + it.html + '</button>').join('');
    sugg.style.display = 'block';
    sugg.querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', () => pick(suggItems[+b.dataset.k])));
  }
  function pick(it) {
    if (!it) return;
    sugg.style.display = 'none'; q.blur();
    if (it.type === 'a') { q.value = it.a; startRoute(it.a); return; }
    q.value = it.p[0];
    if (route) endRoute();
    detail = null; redrawMarkers();
    if (sheetSize() === 'small') setSheet('mid');
    map.easeTo({ center: [it.p[3], it.p[2]], zoom: 11, offset: viewOffset(), duration: 800 });
  }
  q.addEventListener('input', renderSugg);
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
  }
  function syncLegend() {
    const h = hidden();
    document.querySelectorAll('#legend button, #fstat button').forEach((b) => {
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
    toast(h.size === ST_KEYS.length ? 'Alle Farben ausgeblendet. Antippen blendet sie wieder ein.' : ST_LABEL[k] + (off ? ': ausgeblendet' : ': wieder sichtbar'));
  }
  function filterChanged() { store('gl-filter-v4', F); syncFilterUi(); refreshAll(); atLoad(); }
  $('#fkw').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { F.minKw = +b.dataset.v; filterChanged(); } });
  $('#fstat').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) toggleStat(b.dataset.k); });
  $('#legend').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) toggleStat(b.dataset.k); });
  syncLegend();
  $('#fprice').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { F.maxPrice = b.dataset.v === 'x' ? null : +b.dataset.v; filterChanged(); } });
  $('#ftruck').addEventListener('change', (e) => { F.hideTruck = e.target.checked; filterChanged(); });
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

  // ---------- boot ----------
  async function boot() {
    try {
      const V = '?v=' + (window.GL_VERSION || Date.now());
      const countries = await fetchJson('data/countries.json' + V);
      const day = new Date().toISOString().slice(0, 10);
      const [datas, mw, afir, removedList, pkwOkList, opInfoList] = await Promise.all([
        Promise.all(countries.map((c) => fetchJson(c.file + V, 60000).then((d) => [c.code, d]))),
        fetchJson('data/mw.json' + V).catch(() => []),
        fetchJson('data/DE/afir.json' + V + '&d=' + day).catch(() => null),
        fetchJson('data/DE/removed.json' + V).catch(() => null),
        fetchJson('data/DE/lkw-ausnahmen.json' + V).catch(() => null),
        fetchJson('data/DE/betreiber-angaben.json' + V).catch(() => null),
      ]);
      const removed = new Set(((removedList && removedList.sites) || []).map((x) => x.key));
      datas.forEach(([cc, d]) => decodeCountry(cc, d, removed));
      applyPkwOk(pkwOkList);
      applyOpInfo(opInfoList);
      applyAfir(afir);
      MW = mw;
      places.sort((a, b) => b[4] - a[4]);
    } catch (e) {
      $('#loading').textContent = 'Die Ladesäulendaten konnten nicht geladen werden.';
      return;
    }
    const nCar = sites.filter((s) => !isTruckOnly(s)).length;
    $('#istand').innerHTML = '<b>Datenstand:</b> ' + Object.keys(STAND).map((cc) => cc + ' ' + esc(String(STAND[cc]).split('-').reverse().join('.'))).join(', ') +
      ' · ' + nCar.toLocaleString('de-DE') + ' Pkw-Schnellladestandorte ab 50 kW · Preise recherchiert am ' + esc(PSTAND) +
      (AFIR_STAND ? ', Ad-hoc-Preise von EnBW, Tesla, EWE Go und vielen Stadtwerken direkt von den Betreibern (Mobilithek), Stand ' + esc(AFIR_STAND.split('-').reverse().join('.')) : '') + '.' + (AT_KEY ? ' Österreich: live aus dem Ladestellenverzeichnis der E-Control (wird beim Hineinzoomen geladen).' : '');
    $('#loading').style.display = 'none';
    if (AT_KEY && $('#ecinfo')) $('#ecinfo').hidden = false;
    renderList();
    initBackend();
    try { await initMap(); } catch (e) { toast('Die Karte konnte nicht gestartet werden.', 5000); }
    redrawMarkers();
    renderList();
    applyHash();
  }
  boot();
})();
