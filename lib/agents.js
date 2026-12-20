'use strict';
const { loadData, saveData } = require('./store');

const num = (v, max = 1e18) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= max ? v : null;
const str = (v, n = 80) => typeof v === 'string' ? v.slice(0, n) : '';
const list = (v, n, f) => (Array.isArray(v) ? v : v ? [v] : []).slice(0, n).filter(x => x && typeof x === 'object').map(f);
const temp = v => typeof v === 'number' && v > 5 && v < 130 ? Math.round(v * 10) / 10 : null;

// Docker scrive "412MiB", "1.3GB", "820kB".
function size(text) {
  const m = /^([\d.]+)\s*([kKMGT]?)(i?)B$/.exec(String(text || '').trim());
  return m ? Math.round(m[1] * (m[3] ? 1024 : 1000) ** ' KMGT'.indexOf((m[2] || ' ').toUpperCase())) : null;
}
function container(c) {
  const [used, total] = str(c.mem).split('/').map(size), [rx, tx] = str(c.net).split('/').map(size);
  const running = c.state === 'running';
  return { name: str(c.name), image: str(c.image), running, status: str(c.status), cpu: running ? num(c.cpu) : null, ram: { used: used ?? null, total: total ?? null }, net: rx == null || tx == null ? null : { rx, tx }, disk: size(str(c.disk)) };
}

function clean(b, now = Date.now()) {
  const host = str(b && b.host, 60).trim();
  if (!host) return null;
  const temps = list(b.temps, 40, t => ({ name: str(t.name), c: temp(t.c) })).filter(t => t.c !== null);
  const cpuT = temps.filter(t => /cpu|package|tctl|tdie|coretemp|k10temp/i.test(t.name) && !/gpu/i.test(t.name));
  return {
    host, os: str(b.os), cpuModel: str(b.cpuModel), cpu: num(b.cpu, 100), uptime: num(b.uptime), lastSeen: now,
    macs: (Array.isArray(b.macs) ? b.macs : [b.macs]).filter(m => typeof m === 'string').slice(0, 10).map(m => m.slice(0, 17).toUpperCase().replace(/-/g, ':')),
    ram: { used: num(b.ram && b.ram.used), total: num(b.ram && b.ram.total) },
    disks: list(b.disks, 30, d => ({ name: str(d.name), used: num(d.used), total: num(d.total) })).filter(d => d.total),
    gpus: list(b.gpus, 8, g => ({ name: str(g.name), load: num(g.load, 100), temp: temp(g.temp), memUsed: num(g.memUsed), memTotal: num(g.memTotal), power: num(g.power), powerMax: num(g.powerMax) })),
    cores: num(b.cores), net: b.net && num(b.net.rx) !== null && num(b.net.tx) !== null ? { rx: b.net.rx, tx: b.net.tx } : null,
    containers: list(b.containers, 60, container).filter(c => c.name),
    temps, cpuTemp: cpuT.length ? Math.max(...cpuT.map(t => t.c)) : null,
  };
}

class Agents {
  constructor() { this.map = new Map(Object.entries(loadData('agents.json', {}))); this.savedAt = 0; }
  save() { this.savedAt = Date.now(); saveData('agents.json', Object.fromEntries(this.map)); }
  push(body) {
    const a = clean(body);
    if (!a || (!this.map.has(a.host) && this.map.size >= 100)) return false;
    const fresh = !this.map.has(a.host);
    this.map.set(a.host, a);
    if (fresh || Date.now() - this.savedAt > 60e3) this.save();
    return true;
  }
  remove(host) {
    const ok = this.map.delete(host);
    if (ok) this.save();
    return ok;
  }
  list() {
    return [...this.map.values()].map(a => ({ ...a, online: Date.now() - a.lastSeen < 90e3 }))
      .sort((a, b) => b.online - a.online || a.host.localeCompare(b.host));
  }
}
module.exports = { Agents, clean, size };
