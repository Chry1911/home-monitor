'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { ROOT, loadConfig, saveConfig } = require('./store');
const proxmox = require('./proxmox');
const { Synology } = require('./synology');
const { Network } = require('./network');
const { Agents } = require('./agents');
const { History } = require('./history');
const { machines } = require('./machines');
const { alerts } = require('./alerts');

const filled = (o, ...keys) => keys.every(k => o[k]) && !/X$/.test(o.host);
const AGENT_FILES = new Set(['agent-windows.ps1', 'install-windows.ps1', 'agent-linux.sh', 'install-linux.sh']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png' };
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const PAIR_MS = 10 * 60e3;

const sha = v => crypto.createHash('sha256').update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

class UserError extends Error {}

const SOURCES = {
  proxmox: {
    every: 10e3, required: ['host', 'tokenId', 'tokenSecret'], secret: 'tokenSecret',
    open: c => () => proxmox.collect(c),
    parse: b => ({ name: 'Proxmox', host: b.host, port: +b.port || 8006, tokenId: b.tokenId, tokenSecret: b.tokenSecret }),
  },
  synology: {
    every: 60e3, required: ['host', 'user', 'password'], secret: 'password',
    open: c => { const n = new Synology(c); return () => n.collect(); },
    parse: b => ({ name: b.name || 'Synology', host: b.host, port: +b.port || (b.https === false ? 5000 : 5001), https: b.https !== false, user: b.user, password: b.password }),
  },
};

function createHub() {
  const cfg = loadConfig();
  const network = new Network(cfg.network);
  const agents = new Agents();
  const history = new History();
  const sources = { proxmox: [], synology: [] };
  const timers = new Set();
  let stopped = false, pairing = null;

  const later = (fn, ms) => {
    if (stopped) return;
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
  };
  const explain = (e, host) => e.code === 'ECONNREFUSED' ? `${host} rifiuta il collegamento: controlla indirizzo e porta`
    : ['EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'ETIMEDOUT'].includes(e.code) ? `${host} non è raggiungibile` : e.message || e.code;

  function openSource(kind, c, first) {
    const src = { state: { name: c.name || c.host, host: c.host, port: c.port, ...first }, collect: SOURCES[kind].open(c), gone: false };
    const poll = async () => {
      if (src.gone || stopped) return;
      const { name, host, port } = src.state;
      try { src.state = { name, host, port, ...await src.collect(), error: null, updated: Date.now() }; }
      // In caso di errore restano gli ultimi dati, con l'ora a cui risalgono.
      catch (e) { src.state = { ...src.state, error: explain(e, host) }; }
      later(poll, SOURCES[kind].every);
    };
    first ? later(poll, SOURCES[kind].every) : poll();
    return src;
  }
  function startSources() {
    for (const kind of Object.keys(SOURCES)) sources[kind] = cfg[kind].filter(c => filled(c, ...SOURCES[kind].required)).map(c => openSource(kind, c));
  }

  // Prova davvero il collegamento e salva solo se riesce.
  async function connect(kind, body) {
    const def = SOURCES[kind], c = def.parse(body);
    for (const k of Object.keys(c)) if (typeof c[k] === 'string') c[k] = c[k].trim();
    if (!/^[\w.-]+$/.test(c.host || '')) throw new UserError('Indirizzo non valido');
    if (!c[def.secret]) {
      // Il segreto salvato si riusa solo verso lo stesso host: non deve poter finire altrove.
      const old = cfg[kind].find(o => o.host === c.host && o.port === c.port && (o.https !== false) === (c.https !== false));
      c[def.secret] = old && old[def.secret];
    }
    if (!filled(c, ...def.required)) throw new UserError('Compila tutti i campi');
    let first;
    try { first = await def.open(c)(); } catch (e) { throw new UserError(explain(e, c.host)); }
    sources[kind].forEach(s => { s.gone = true; });
    cfg[kind] = [c];
    saveConfig(cfg);
    sources[kind] = [openSource(kind, c, { ...first, error: null, updated: Date.now() })];
  }
  function disconnect(kind) {
    sources[kind].forEach(s => { s.gone = true; });
    sources[kind] = [];
    cfg[kind] = [];
    saveConfig(cfg);
  }

  function snapshot() {
    const s = { now: Date.now(), network: { ...network.status }, proxmox: sources.proxmox.map(p => p.state), synology: sources.synology.map(n => n.state), pcs: agents.list() };
    s.devices = network.list({ guests: s.proxmox.flatMap(p => p.guests || []), agents: s.pcs });
    s.machines = machines(s);
    s.alerts = alerts(s, cfg.thresholds);
    return s;
  }
  function publicState() {
    const s = snapshot();
    const t = history.read('', 'hour', []);
    return {
      now: s.now, network: s.network, thresholds: cfg.thresholds, alerts: s.alerts, devices: s.devices, trace: { start: t.start, step: t.step, points: t.points },
      machines: s.machines.map(m => ({ ...m, trace: history.read(m.id, 'hour', ['cpu'], s.now).cpu })),
      connected: { proxmox: s.proxmox.length > 0, synology: s.synology.length > 0 },
    };
  }
  function record() {
    for (const m of snapshot().machines) if (m.online) history.add(m.id, { cpu: m.cpu, ram: m.ramPct, temp: m.temp });
    history.save();
    later(record, 10e3);
  }

  function pair(code, ip) {
    const bad = () => new UserError('Codice errato o scaduto');
    if (!pairing || Date.now() > pairing.until) { pairing = null; throw bad(); }
    if (!same(String(code).replace(/\s/g, ''), pairing.code)) {
      if (++pairing.failed >= 5) pairing = null;
      throw bad();
    }
    pairing = null;
    return { token: cfg.agentToken };
  }

  function settings() {
    const hide = (kind, keys) => cfg[kind].filter(c => filled(c, 'host')).map(c => Object.fromEntries(keys.map(k => [k, c[k]])))[0] || null;
    return {
      proxmox: hide('proxmox', ['host', 'port', 'tokenId']), synology: hide('synology', ['name', 'host', 'port', 'https', 'user']),
      thresholds: cfg.thresholds, hasPassword: !!cfg.dashboardPassword, port: server.address().port, addresses: addresses(), agentToken: cfg.agentToken,
    };
  }
  const addresses = () => Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')).map(i => i.address);

  const hasToken = req => !!req.headers['x-agent-token'] && same(req.headers['x-agent-token'], cfg.agentToken);
  function hasPassword(req) {
    const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
    return !!cfg.dashboardPassword && !!m && same(Buffer.from(m[1], 'base64').toString('utf8').replace(/^[^:]*:/, ''), cfg.dashboardPassword);
  }
  // Le impostazioni si toccano solo dal PC su cui gira il programma, oppure con la password.
  const isLocal = req => /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
  const isAdmin = req => isLocal(req) || hasPassword(req);

  async function readBody(req) {
    const parts = [];
    let size = 0;
    for await (const d of req) {
      size += d.length;
      if (size > 65536) throw new SyntaxError('troppo grande');
      parts.push(d);
    }
    const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
    if (!v || typeof v !== 'object') throw new SyntaxError('oggetto atteso');
    return v;
  }

  function staticFile(url) {
    const dist = path.join(ROOT, 'dist');
    const file = path.normalize(path.join(dist, url === '/' ? 'index.html' : url));
    if (!file.startsWith(dist + path.sep) || !MIME[path.extname(file)]) return null;
    try { return { body: fs.readFileSync(file), type: MIME[path.extname(file)], immutable: url.startsWith('/assets/') }; } catch { return null; }
  }

  const POST = {
    '/api/scan': () => { network.scan(); },
    '/api/device': b => { if (!network.edit(b.mac, b)) throw new UserError('Dispositivo non trovato'); },
    '/api/pc/remove': b => { agents.remove(b.host); },
  };
  const ADMIN = {
    '/api/settings/proxmox': b => connect('proxmox', b),
    '/api/settings/synology': b => connect('synology', b),
    '/api/settings/disconnect': b => { if (!Object.hasOwn(SOURCES, b.kind)) throw new UserError('Sorgente sconosciuta'); disconnect(b.kind); },
    '/api/settings/thresholds': b => {
      for (const k of Object.keys(cfg.thresholds)) if (b[k] >= 1 && b[k] <= 150) cfg.thresholds[k] = +b[k];
      saveConfig(cfg);
    },
    '/api/settings/password': b => { cfg.dashboardPassword = String(b.password || '').slice(0, 200); saveConfig(cfg); },
    '/api/pair/start': () => {
      pairing = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + PAIR_MS, failed: 0 };
      return { code: pairing.code, until: pairing.until };
    },
  };

  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', ...extra });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}));
    };
    try {
      const u = new URL(req.url, 'http://x'), url = u.pathname, GET = req.method === 'GET';
      const file = url.startsWith('/agent/') && url.slice(7);
      if (GET && AGENT_FILES.has(file)) return send(200, fs.readFileSync(path.join(ROOT, 'agents', file)), 'text/plain; charset=utf-8');
      if (GET && url === '/api/hello') return send(200, { app: 'home-monitor', name: os.hostname() });
      if (req.method === 'POST' && url === '/api/agent') {
        if (!hasToken(req)) return send(401, { error: 'token non valido' });
        return agents.push(await readBody(req)) ? send(200) : send(400, { error: 'dati non validi' });
      }
      if (req.method === 'POST' && url === '/api/pair') return send(200, pair((await readBody(req)).code));
      if (cfg.dashboardPassword && !hasPassword(req) && !hasToken(req) && !isLocal(req)) {
        return send(401, 'Password richiesta', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="Home Monitor", charset="UTF-8"' });
      }
      if (GET && url === '/api/state') return send(200, { ...publicState(), admin: isAdmin(req) });
      if (GET && url === '/api/history') return send(200, history.read(u.searchParams.get('id') || '', u.searchParams.get('range') === 'day' ? 'day' : 'hour'));
      if (GET && url === '/api/settings') return isAdmin(req) ? send(200, settings()) : send(403, { error: 'non ammesso' });
      if (GET) {
        const f = staticFile(url);
        return f ? send(200, f.body, f.type, f.immutable ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}) : send(404, { error: 'non trovato' });
      }
      if (req.method === 'POST') {
        // Intestazione che un altro sito non può aggiungere: blocca le richieste inviate da pagine esterne.
        if (req.headers['x-home-monitor'] !== '1') return send(403, { error: 'richiesta non ammessa' });
        const admin = Object.hasOwn(ADMIN, url);
        if (admin && !isAdmin(req)) return send(403, { error: 'Apri le impostazioni dal PC su cui gira Home Monitor, oppure imposta una password' });
        const fn = admin ? ADMIN[url] : Object.hasOwn(POST, url) && POST[url];
        if (fn) return send(200, await fn(await readBody(req)));
      }
      send(404, { error: 'non trovato' });
    } catch (e) {
      const bad = e instanceof SyntaxError || e instanceof UserError;
      if (!bad) console.error(e);
      if (!res.headersSent) send(bad ? 400 : 500, { error: e instanceof UserError ? e.message : bad ? 'richiesta non valida' : 'errore interno' });
    }
  });

  return {
    token: cfg.agentToken,
    start: () => new Promise((resolve, reject) => {
      server.once('error', e => reject(e.code === 'EADDRINUSE' ? new Error(`La porta ${cfg.port} è già in uso da un altro programma`) : e));
      server.listen(cfg.port, cfg.bind, () => {
        startSources();
        later(record, 3e3);
        (async function loop() { await network.scan(); later(loop, network.status.error ? 10e3 : Math.max(20, cfg.network.scanSeconds) * 1000); })();
        resolve(server.address().port);
      });
    }),
    stop() {
      stopped = true;
      timers.forEach(clearTimeout);
      server.close();
      server.closeAllConnections();
      history.save(true);
    },
  };
}
module.exports = { createHub };
