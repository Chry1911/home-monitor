'use strict';
const { loadData, saveData } = require('./store');

// Due risoluzioni: 30 secondi per l'ultima ora, 5 minuti per le ultime 24 ore.
const RES = { hour: { step: 30e3, keep: 120 }, day: { step: 300e3, keep: 288 } };
const KEYS = ['cpu', 'ram', 'temp'];
const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;

class History {
  constructor() {
    this.series = new Map(Object.entries(loadData('history.json', {})));
    this.savedAt = Date.now();
  }

  // Ogni punto tiene somma e conteggio per metrica: la media si calcola in lettura.
  add(id, sample, now = Date.now()) {
    let s = this.series.get(id);
    if (!s) this.series.set(id, s = { hour: [], day: [] });
    for (const [name, { step, keep }] of Object.entries(RES)) {
      const t = Math.floor(now / step) * step, list = s[name];
      let p = list[list.length - 1];
      if (!p || p.t !== t) { list.push(p = { t }); while (list[0].t <= t - step * keep) list.shift(); }
      for (const k of KEYS) if (sample[k] != null) { const q = p[k] ??= [0, 0]; q[0] = r1(q[0] + sample[k]); q[1]++; }
    }
  }

  // Griglia a passo fisso: i buchi restano null, così un PC spento si vede come interruzione.
  read(id, range = 'hour', keys = KEYS, now = Date.now()) {
    const { step, keep } = RES[range];
    const start = Math.floor(now / step) * step - step * (keep - 1);
    const out = { start, step, points: keep };
    for (const k of keys) out[k] = Array(keep).fill(null);
    for (const p of this.series.get(id)?.[range] || []) {
      const i = (p.t - start) / step;
      if (i >= 0 && i < keep) for (const k of keys) if (p[k]) out[k][i] = r1(p[k][0] / p[k][1]);
    }
    return out;
  }

  save(force) {
    if (!force && Date.now() - this.savedAt < 300e3) return;
    this.savedAt = Date.now();
    for (const [id, s] of this.series) if (!s.day.length || s.day[s.day.length - 1].t < Date.now() - 86400e3) this.series.delete(id);
    saveData('history.json', Object.fromEntries(this.series));
  }
}
module.exports = { History };
