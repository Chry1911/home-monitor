'use strict';
const { request } = require('./http');

const LOGIN_ERRORS = {
  400: 'utente o password errati', 401: 'account disabilitato', 402: 'permesso negato',
  403: "l'account richiede la verifica in due passaggi: usa un utente dedicato senza 2FA",
  404: 'codice 2FA errato', 406: "l'account deve attivare la 2FA", 407: 'IP bloccato dal NAS (Blocco automatico)',
  408: 'password scaduta', 409: 'password scaduta', 410: 'la password va cambiata',
};
const LOGIN_RETRY_MS = 30 * 60e3;

class Synology {
  constructor(cfg) { this.cfg = cfg; this.sid = null; this.blockedUntil = 0; this.lastLoginError = null; }

  async raw(file, params) {
    const secure = this.cfg.https !== false;
    const r = await request({
      host: this.cfg.host, port: this.cfg.port || (secure ? 5001 : 5000), secure, method: 'POST',
      path: `/webapi/${file}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    if (!r.json) throw new Error(`Risposta inattesa dal Synology (HTTP ${r.status}): controlla host, porta e https`);
    return r.json;
  }

  async login() {
    // Dopo un login fallito aspettiamo: insistere farebbe scattare il Blocco automatico di DSM.
    if (Date.now() < this.blockedUntil) throw this.lastLoginError;
    const info = await this.raw('query.cgi', { api: 'SYNO.API.Info', version: 1, method: 'query', query: 'SYNO.API.Auth' });
    const auth = info.data && info.data['SYNO.API.Auth'] || { path: 'entry.cgi', maxVersion: 6 };
    const r = await this.raw(auth.path, {
      api: 'SYNO.API.Auth', version: Math.min(auth.maxVersion, 6), method: 'login',
      account: this.cfg.user, passwd: this.cfg.password, session: 'FileStation', format: 'sid',
    });
    if (!r.success) {
      const code = r.error && r.error.code;
      this.blockedUntil = Date.now() + LOGIN_RETRY_MS;
      this.lastLoginError = new Error(`Accesso al Synology fallito: ${LOGIN_ERRORS[code] || 'errore ' + code}. Correggi config.json e riavvia`);
      throw this.lastLoginError;
    }
    this.sid = r.data.sid;
  }

  async call(api, version, method, extra = {}) {
    for (let attempt = 0; ; attempt++) {
      if (!this.sid) await this.login();
      const r = await this.raw('entry.cgi', { api, version, method, ...extra, _sid: this.sid });
      if (r.success) return r.data;
      const code = r.error && r.error.code;
      if ([106, 107, 119].includes(code) && attempt === 0) { this.sid = null; continue; }
      const e = new Error(`${api}: errore ${code}`);
      e.api = true;
      throw e;
    }
  }

  async collect() {
    // Un'API negata è normale per un utente non amministratore; un errore di rete invece va segnalato.
    const opt = p => p.catch(e => { if (e.api) return null; throw e; });
    const storage = await opt(this.call('SYNO.Storage.CGI.Storage', 1, 'load_info'));
    const info = await opt(this.call('SYNO.DSM.Info', 2, 'getinfo'));
    const util = await opt(this.call('SYNO.Core.System.Utilization', 1, 'get'));
    const out = {
      model: info && info.model, version: info && info.version_string, temp: info && info.temperature || null,
      uptime: info && info.uptime, cpu: null, ram: null, volumes: [], disks: [], note: null,
    };
    if (util && util.cpu) out.cpu = Math.min(100, ['user_load', 'system_load', 'other_load'].reduce((s, k) => s + (+util.cpu[k] || 0), 0));
    if (util && util.memory) {
      const total = +util.memory.memory_size * 1024;
      out.ram = { total, used: total * util.memory.real_usage / 100 };
    }
    if (storage && storage.volumes) {
      out.volumes = storage.volumes.filter(v => v.size).map(v => ({
        name: v.vol_path || v.id, status: v.status, used: +v.size.used, total: +v.size.total }));
      out.disks = (storage.disks || []).map(d => ({
        name: d.longName || d.name || d.id, model: (d.model || '').trim(), temp: d.temp > 0 ? d.temp : null,
        status: d.status, total: +d.size_total || null }));
    } else {
      // Utente senza privilegi: le cartelle condivise dicono comunque lo spazio dei volumi.
      const d = await this.call('SYNO.FileStation.List', 2, 'list_share', { additional: '["volume_status","real_path"]' });
      const vols = new Map();
      for (const s of d.shares || []) {
        const a = s.additional || {}, v = a.volume_status;
        if (!v) continue;
        const name = (/^\/volume[^/]*/.exec(a.real_path || '') || [s.path])[0];
        vols.set(name, { name, status: 'normal', used: v.totalspace - v.freespace, total: v.totalspace });
      }
      out.volumes = [...vols.values()];
      out.note = out.volumes.length
        ? 'Temperatura e stato dei dischi richiedono un utente amministratore di DSM'
        : "L'utente non vede nessuna cartella condivisa: dagli accesso in lettura ad almeno una";
    }
    return out;
  }
}

module.exports = { Synology };
