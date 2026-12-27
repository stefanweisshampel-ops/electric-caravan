// Route als Linie: km ab Start, verbrauchte km (ohne Fähre) und die nächste Stelle zu einem Punkt.

const KY = 110.57, RAD = Math.PI / 180;
const kxBei = (lat) => 111.32 * Math.cos(lat * RAD);
const ZELLE = 0.1; // Grad, für die schnelle Suche

export class Strecke {
  /** route: Ergebnis eines Routendiensts, siehe routendienst.js */
  constructor(route) {
    const p = route.punkte, n = p.length;
    if (n < 2) throw new Error('Route ohne Linie');
    this.p = p;
    const autobahn = new Uint8Array(n), faehre = new Uint8Array(n);
    route.autobahn.forEach(([a, b]) => autobahn.fill(1, a, b));
    route.faehre.forEach(([a, b]) => faehre.fill(1, a, b));
    this.autobahn = autobahn;
    const roh = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const kx = kxBei((p[i][1] + p[i - 1][1]) / 2);
      roh[i] = roh[i - 1] + Math.hypot((p[i][0] - p[i - 1][0]) * kx, (p[i][1] - p[i - 1][1]) * KY);
    }
    // Auf die Länge laut Routendienst strecken; die eigene Rechnung weicht nur minimal ab
    const f = route.km > 0 && roh[n - 1] > 0 ? route.km / roh[n - 1] : 1;
    this.km = roh.map((x) => x * f);
    this.v = new Float64Array(n);
    for (let i = 1; i < n; i++) this.v[i] = this.v[i - 1] + (faehre[i - 1] ? 0 : this.km[i] - this.km[i - 1]);
    this.laengeKm = this.km[n - 1];
    this.verbrauchKm = this.v[n - 1];
    this.zellen = new Map();
    for (let i = 0; i < n - 1; i++) {
      if (faehre[i]) continue; // auf der Fähre gibt es keine Ladestopps
      const x0 = Math.floor(Math.min(p[i][0], p[i + 1][0]) / ZELLE), x1 = Math.floor(Math.max(p[i][0], p[i + 1][0]) / ZELLE);
      const y0 = Math.floor(Math.min(p[i][1], p[i + 1][1]) / ZELLE), y1 = Math.floor(Math.max(p[i][1], p[i + 1][1]) / ZELLE);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = y + ':' + x;
        if (!this.zellen.has(k)) this.zellen.set(k, []);
        this.zellen.get(k).push(i);
      }
    }
  }

  /** Ausgedünnte Linie für die Karte (Douglas-Peucker): höchstens toleranzKm neben der Route, auf rund 10 m gerundet */
  linie(toleranzKm = 0.05) {
    const p = this.p, n = p.length, bleibt = new Uint8Array(n), offen = [[0, n - 1]];
    bleibt[0] = bleibt[n - 1] = 1;
    while (offen.length) {
      const [a, b] = offen.pop(), kx = kxBei((p[a][1] + p[b][1]) / 2);
      const ex = (p[b][0] - p[a][0]) * kx, ey = (p[b][1] - p[a][1]) * KY, l2 = ex * ex + ey * ey;
      let weit = toleranzKm, wo = -1;
      for (let i = a + 1; i < b; i++) {
        const x = (p[i][0] - p[a][0]) * kx, y = (p[i][1] - p[a][1]) * KY;
        const t = l2 ? Math.max(0, Math.min(1, (x * ex + y * ey) / l2)) : 0;
        const d = Math.hypot(x - t * ex, y - t * ey);
        if (d > weit) { weit = d; wo = i; }
      }
      if (wo > 0) { bleibt[wo] = 1; offen.push([a, wo], [wo, b]); }
    }
    const r4 = (x) => Math.round(x * 1e4) / 1e4;
    return p.filter((q, i) => bleibt[i]).map((q) => [r4(q[0]), r4(q[1])]);
  }

  /** Punkt [lon, lat] bei km ab Start */
  punktBei(km) {
    const a = this.km;
    if (km <= 0) return this.p[0];
    if (km >= this.laengeKm) return this.p[this.p.length - 1];
    let lo = 0, hi = a.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= km) lo = m; else hi = m; }
    const t = a[hi] > a[lo] ? (km - a[lo]) / (a[hi] - a[lo]) : 0;
    return [this.p[lo][0] + t * (this.p[hi][0] - this.p[lo][0]), this.p[lo][1] + t * (this.p[hi][1] - this.p[lo][1])];
  }

  /** Fahrtrichtung in Grad (0 = Norden, 90 = Osten), über ±spanne km gemittelt */
  kurs(km, spanne) {
    const a = this.punktBei(km - spanne), b = this.punktBei(km + spanne);
    return (Math.atan2((b[0] - a[0]) * kxBei((a[1] + b[1]) / 2), (b[1] - a[1]) * KY) / RAD + 360) % 360;
  }

  /** Nächste Stelle der Route: { abstandKm, km, v, seite: 'rechts'|'links', autobahn } oder null, wenn weiter als maxKm weg */
  naechste(lat, lon, maxKm) {
    const kx = kxBei(lat), dy = maxKm / KY, dx = maxKm / kx;
    let best = maxKm, bi = -1, bt = 0;
    for (let y = Math.floor((lat - dy) / ZELLE); y <= Math.floor((lat + dy) / ZELLE); y++) {
      for (let x = Math.floor((lon - dx) / ZELLE); x <= Math.floor((lon + dx) / ZELLE); x++) {
        const liste = this.zellen.get(y + ':' + x);
        if (!liste) continue;
        for (const i of liste) {
          const ax = (this.p[i][0] - lon) * kx, ay = (this.p[i][1] - lat) * KY;
          const ex = (this.p[i + 1][0] - lon) * kx - ax, ey = (this.p[i + 1][1] - lat) * KY - ay;
          const l2 = ex * ex + ey * ey;
          const t = l2 ? Math.max(0, Math.min(1, -(ax * ex + ay * ey) / l2)) : 0;
          const d = Math.hypot(ax + t * ex, ay + t * ey);
          if (d <= best) { best = d; bi = i; bt = t; }
        }
      }
    }
    if (bi < 0) return null;
    const km = this.km[bi] + bt * (this.km[bi + 1] - this.km[bi]);
    const q = this.punktBei(km), k = this.kurs(km, 0.15) * RAD;
    // Kreuzprodukt Fahrtrichtung × Richtung zur Station: negativ = rechts der Fahrbahn
    const kreuz = Math.sin(k) * (lat - q[1]) * KY - Math.cos(k) * (lon - q[0]) * kx;
    return {
      abstandKm: best, km, v: this.v[bi] + bt * (this.v[bi + 1] - this.v[bi]),
      seite: kreuz < 0 ? 'rechts' : 'links', autobahn: this.autobahn[bi] === 1,
    };
  }
}
