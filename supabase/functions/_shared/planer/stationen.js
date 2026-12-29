// Stationsdaten (data/…) und Bewertungen zusammenführen, wie decodeCountry, applyPkwOk, applyOpInfo, applyAfir,
// applyKorrekturen und applyStats in app.js. Österreich kommt hier nie vor: Die E-Control-Daten dürfen nicht gespeichert werden.

const KX = 111.32 * Math.cos((51 * Math.PI) / 180), KY = 110.57;
const dist = (a, b, c, d) => Math.hypot((a - c) * KY, (b - d) * KX);
export const keyOf = (cc, lat, lon) => cc + '-' + lat.toFixed(4) + '_' + lon.toFixed(4);
const cellOf = (lat, lon) => Math.round(lat / 0.01) + ':' + Math.round(lon / 0.01);

function dekodiere(cc, d, entfernt, sites) {
  const prices = d.prices || [], adac = d.adac || {}, motion = d.motion || {}, enbwm = d.enbwm || {}, opPrice = d.opPrice || [];
  d.sites.forEach((r) => {
    const key = keyOf(cc, r[0], r[1]);
    if (entfernt.has(key)) return;
    const fl = r[8], pi = opPrice[r[2]], p = pi >= 0 ? prices[pi] : null;
    const teile = r[4].split(', ');
    sites.push({
      key, cc, lat: r[0], lon: r[1], op: d.ops[r[2]], name: r[3], addr: r[4], extra: r[5], kw: r[6], n: r[7],
      ccs: !!(fl & 1), truck: !!(fl & 32), rest: !!(fl & 64), h24: !!(fl & 16), hours: r[9], mw: r[11],
      city: (teile[teile.length - 1] || '').replace(/^\d{4}\s?[A-Z]{2}\s+|^\d{3}\s\d{2}\s+|^\d{2}-\d{3}\s+|^\d{4,5}\s*/, ''),
      price: p,
      adac: p && adac[p.k] != null ? adac[p.k] : null,
      motion: p && motion[p.k] != null ? motion[p.k] : null,
      enbwm: p && enbwm[p.k] != null ? enbwm[p.k] : null,
      padhoc: r[13] != null ? r[13] : null,
      src: r[14] || '',
      zusatz: r[14] === 'zusatz' ? (d.meta || [])[r[2]] || {} : null,
      st: null, stNeu: null, korr: null, afir: null, opInfo: null, pkwOk: null,
    });
  });
}

/**
 * site_stats nennt nur Summen. Liegt an einem korrigierten Standort die letzte Bewertung nicht vor dem Stichtag, kommen die
 * einzelnen Bewertungen dazu: r.neu = Bewertungen ab dem Stichtag. hole(schluessel) liefert die Zeilen aus site_ratings.
 */
export async function neuereStimmen(bewertungen, korrekturen, hole) {
  await Promise.all(((korrekturen && korrekturen.sites) || []).filter((x) => x.status).flatMap((x) => bewertungen
    .filter((r) => r.last_at >= x.ab && dist(x.lat, x.lon, r.lat, r.lon) < 0.15)
    .map(async (r) => {
      const neu = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 };
      (await hole(r.site_key)).forEach((z) => { if (z.updated_at >= x.ab) neu[z.status]++; });
      r.neu = neu;
    })));
}

/**
 * daten: { laender: { DE: sites.json, … }, entfernt, lkwAusnahmen, betreiberAngaben, zusatz, afir, korrekturen } (Dateien aus data/)
 * bewertungen: Zeilen aus site_stats. Fehlen sie, wird abgebrochen, sonst erschienen schwarze Stationen als unbewertet.
 */
export function baueStationen(daten, bewertungen) {
  if (!Array.isArray(bewertungen)) throw new Error('Bewertungen fehlen');
  const sites = [];
  const entfernt = new Set(((daten.entfernt && daten.entfernt.sites) || []).map((x) => x.key));
  Object.keys(daten.laender).filter((cc) => cc !== 'AT').forEach((cc) => dekodiere(cc, daten.laender[cc], entfernt, sites));

  // Ladeparks außerhalb des Registers: nur, solange das Register dort noch nichts vom selben Betreiber hat
  if (daten.laender.DE && daten.zusatz && daten.zusatz.sites) {
    const de = sites.filter((s) => s.cc === 'DE'), z = daten.zusatz;
    const frei = z.sites.filter((r) => !(((z.meta || [])[r[2]] || {}).betreiber || [])
      .some((b) => de.some((s) => dist(r[0], r[1], s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(b))));
    dekodiere('DE', { ...z, sites: frei }, entfernt, sites);
    sites.forEach((x) => { if (x.zusatz && x.zusatz.hinweis) x.opInfo = { hinweis: x.zusatz.hinweis }; });
  }
  ((daten.lkwAusnahmen && daten.lkwAusnahmen.sites) || []).forEach((x) => sites.forEach((s) => {
    if (!s.truck || dist(x.lat, x.lon, s.lat, s.lon) >= 0.15) return;
    s.pkwOk = x;
    if (x.durchfahrt && !s.opInfo) s.opInfo = x;
  }));
  ((daten.betreiberAngaben && daten.betreiberAngaben.sites) || []).forEach((x) => sites.forEach((s) => {
    if (dist(x.lat, x.lon, s.lat, s.lon) < 0.15 && (s.op || '').toLowerCase().includes(x.betreiber)) s.opInfo = x;
  }));

  ((daten.korrekturen && daten.korrekturen.sites) || []).forEach((x) => {
    let best = null, bd = 0.15; // nur der nächste passende Standort
    sites.forEach((s) => {
      const d = dist(x.lat, x.lon, s.lat, s.lon);
      if (d < bd && (s.op || '').toLowerCase().includes(x.betreiber)) { bd = d; best = s; }
    });
    if (best) best.korr = x;
  });

  const nachKey = new Map(), grid = new Map();
  sites.forEach((s) => {
    nachKey.set(s.key, s);
    const c = cellOf(s.lat, s.lon);
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push(s);
  });
  const a = daten.afir;
  if (a && a.s) Object.keys(a.s).forEach((k) => {
    const s = nachKey.get(k), v = a.s[k];
    if (s) s.afir = { tag: v[0], trailer: !!v[5], src: a.src[v[4]] || null };
  });

  // Alle Schlüssel eines Standorts zusammenzählen, auch ältere nach einer Koordinatenkorrektur (bis 150 m)
  const naechste = (lat, lon) => {
    let best = null, bd = 0.15;
    const cy = Math.round(lat / 0.01), cx = Math.round(lon / 0.01);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      (grid.get(cy + dy + ':' + (cx + dx)) || []).forEach((s) => {
        const dd = dist(lat, lon, s.lat, s.lon);
        if (dd < bd) { bd = dd; best = s; }
      });
    }
    return best;
  };
  bewertungen.forEach((r) => {
    const s = nachKey.get(r.site_key) || (typeof r.lat === 'number' && typeof r.lon === 'number' ? naechste(r.lat, r.lon) : null);
    if (!s) return;
    const st = s.st || (s.st = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 });
    Object.keys(st).forEach((k) => { st[k] += r['n_' + k] | 0; });
    if (r.neu) {
      const n = s.stNeu || (s.stNeu = { ja: 0, rangieren: 0, eng: 0, nein: 0, ungeeignet: 0 });
      Object.keys(n).forEach((k) => { n[k] += r.neu[k]; });
    }
  });
  return sites;
}
