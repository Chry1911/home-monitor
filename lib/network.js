'use strict';
const os = require('os');
const net = require('net');
const dgram = require('dgram');
const { Resolver } = require('dns').promises;
const { execFile } = require('child_process');
const { encodeQuery, decodePtr, NBSTAT, decodeNbstat } = require('./dns');
const { vendor, isPrivateMac } = require('./vendors');
const { loadData, saveData } = require('./store');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toInt = ip => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
const toIp = n => [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
const normMac = m => m.toUpperCase().replace(/-/g, ':');
const PORTS = [22, 80, 135, 445, 554, 631, 5000, 5001, 8006, 8009, 9100, 62078];
const PORTS_EVERY = 6 * 3600e3;
const SERVICES = {
  '_googlecast._tcp.local': 'cast', '_androidtvremote2._tcp.local': 'androidtv', '_apple-mobdev2._tcp.local': 'apple-mobile',
  '_ipp._tcp.local': 'printer', '_printer._tcp.local': 'printer', '_hap._tcp.local': 'homekit',
};

function subnetHosts(cidr) {
  const [ip, bits] = cidr.split('/');
  if (!net.isIPv4(ip) || !(+bits >= 22 && +bits <= 30)) throw new Error(`Sottorete non valida: ${cidr} (serve da /22 a /30)`);
  const size = 2 ** (32 - bits), base = Math.floor(toInt(ip) / size) * size;
  return Array.from({ length: size - 2 }, (_, i) => toIp(base + i + 1));
}

// L'indirizzo usato per uscire dalla rete, scelto dal sistema (connect UDP non invia pacchetti).
function localInterface() {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4');
    s.once('error', reject);
    s.connect(53, '192.0.2.1', () => {
      const ip = s.address().address;
      s.close();
      const i = Object.values(os.networkInterfaces()).flat().find(x => x.address === ip);
      if (!i) return reject(new Error('Nessuna rete attiva'));
      resolve({ ip, mac: normMac(i.mac), cidr: `${ip}/${Math.max(+i.cidr.split('/')[1], 24)}` });
    });
  });
}

const run = (cmd, args) => new Promise((resolve, reject) =>
  execFile(cmd, args, { windowsHide: true, timeout: 20000, maxBuffer: 4e6 }, (e, out) => e ? reject(e) : resolve(out)));

function parseNeigh(text, re) {
  const list = [];
  for (const l of text.split(/\r?\n/)) {
    const m = re.exec(l.trim());
    if (m) list.push({ ip: m[1], mac: normMac(m[2]) });
  }
  return { gateway: (/^gw (\d\S+)/m.exec(text) || [])[1] || null, list };
}
const RE_WIN = /^(\d+(?:\.\d+){3}) ([0-9A-F]{2}(?:-[0-9A-F]{2}){5})$/i;
const RE_LINUX = /^(\d+(?:\.\d+){3}) .*lladdr ([0-9a-f:]{17}).*REACHABLE/i;

async function neighbours() {
  if (process.platform === 'win32') {
    return parseNeigh(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$n=@(Get-NetNeighbor -AddressFamily IPv4 | Where-Object {$_.State -eq 'Reachable'} | ForEach-Object {$_.IPAddress+' '+$_.LinkLayerAddress});" +
      "$g=(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object {$_.RouteMetric+$_.InterfaceMetric} | Select-Object -First 1).NextHop;" +
      "'gw '+$g; $n"]), RE_WIN);
  }
  const [n, r] = await Promise.all([run('ip', ['-4', 'neigh']), run('ip', ['-4', 'route', 'show', 'default'])]);
  return parseNeigh(`gw ${(/via (\S+)/.exec(r) || [])[1] || ''}\n${n}`, RE_LINUX);
}

// Un datagramma a ogni indirizzo obbliga il sistema a fare ARP: rispondono anche i dispositivi che ignorano il ping.
async function sweep(hosts) {
  const s = dgram.createSocket('udp4');
  s.on('error', () => {});
  for (let i = 0; i < hosts.length; i++) {
    s.send(Buffer.alloc(1), 9, hosts[i], () => {});
    if (i % 32 === 31) await sleep(60);
  }
  await sleep(500);
  s.close();
}

async function askNames(ips, localIp) {
  const names = {}, services = {};
  const s = dgram.createSocket('udp4');
  s.on('error', () => {});
  s.on('message', (msg, from) => {
    try {
      if (from.port === 137) { const n = decodeNbstat(msg); if (n) names[from.address] ??= n; return; }
      for (const { name, target } of decodePtr(msg)) {
        const rev = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\.in-addr\.arpa$/.exec(name);
        if (rev) { if (rev.slice(1).reverse().join('.') === from.address) names[from.address] = target.replace(/\.local$/, ''); }
        else if (Object.hasOwn(SERVICES, name)) (services[from.address] ??= new Set()).add(SERVICES[name]);
      }
    } catch { /* pacchetto malformato: ignorato */ }
  });
  await new Promise((ok, ko) => { s.once('error', ko); s.bind(0, localIp, ok); });
  try { s.setMulticastInterface(localIp); } catch { /* interfaccia senza multicast */ }
  for (let round = 0; round < 2; round++) {
    s.send(encodeQuery(Object.keys(SERVICES)), 5353, '224.0.0.251', () => {});
    for (const ip of ips) {
      s.send(encodeQuery([ip.split('.').reverse().join('.') + '.in-addr.arpa']), 5353, '224.0.0.251', () => {});
      s.send(NBSTAT, 137, ip, () => {});
    }
    await sleep(1500);
  }
  s.close();
  return { names, services };
}

const portOpen = (ip, port) => new Promise(resolve => {
  const s = net.connect({ host: ip, port });
  const end = v => { s.destroy(); resolve(v); };
  s.setTimeout(900, () => end(false));
  s.once('connect', () => end(true));
  s.once('error', () => end(false));
});

const PHONE = /iphone|android|galaxy|pixel|redmi|xiaomi|poco|oppo|oneplus|realme|honor|huawei|motorola|\bSM-[A-Z]\d/i;
function classify(d, ctx = {}) {
  const has = p => (d.ports || []).includes(p), svc = s => (d.services || []).includes(s);
  const name = d.hostname || '';
  if (d.ip && d.ip === ctx.gateway) return { type: 'router' };
  if (has(8006)) return { type: 'proxmox' };
  if (ctx.guestMacs && ctx.guestMacs.has(d.mac)) return { type: 'vm' };
  if (['Synology', 'QNAP'].includes(d.vendor)) return { type: 'nas' };
  if (['Proxmox', 'QEMU', 'VMware', 'Hyper-V'].includes(d.vendor)) return { type: 'vm' };
  if (d.self || ctx.agentMacs && ctx.agentMacs.has(d.mac)) return { type: 'pc' };
  if (/ipad|tablet|galaxy-tab/i.test(name)) return { type: 'tablet' };
  if (svc('cast') || svc('androidtv') || /\btv\b|bravia|chromecast|roku|firetv/i.test(name)) return { type: 'tv' };
  if (/^PS[345]\b|playstation|xbox|nintendo/i.test(name)) return { type: 'console' };
  if (PHONE.test(name)) return { type: 'phone' };
  if (svc('printer') || has(9100) || has(631)) return { type: 'printer' };
  if (has(62078) || svc('apple-mobile')) return { type: 'phone', guess: true };
  if (has(135) || has(445) || /desktop-|laptop|macbook|imac|\bpc\b/i.test(name)) return { type: 'pc' };
  if (has(554)) return { type: 'camera', guess: true };
  if (svc('homekit') || d.vendor === 'Espressif') return { type: 'iot' };
  // Un telefono non offre servizi: con porte aperte è più probabile un piccolo server.
  if (isPrivateMac(d.mac) && !(d.ports || []).length) return { type: 'phone', guess: true };
  return { type: 'unknown' };
}

class Network {
  constructor(cfg) {
    this.cfg = cfg;
    this.devices = loadData('devices.json', {});
    this.status = { scanning: false, lastScan: null, subnet: null, gateway: null, error: null, failures: 0 };
  }

  scan() {
    this.running ??= this._scan()
      .then(() => { Object.assign(this.status, { error: null, failures: 0 }); }, e => { this.status.error = e.message; this.status.failures++; })
      .finally(() => { this.status.scanning = false; this.running = null; });
    return this.running;
  }

  async _scan() {
    this.status.scanning = true;
    const me = await localInterface();
    const cidr = this.cfg.subnet && this.cfg.subnet !== 'auto' ? this.cfg.subnet : me.cidr;
    const hosts = subnetHosts(cidr), inNet = new Set(hosts);
    await sweep(hosts);
    const found = new Map([[me.mac, me.ip]]);
    let gateway = null;
    // Due letture: le voci ARP già in cache vengono riverificate solo dopo alcuni secondi.
    for (const wait of [2500, 6000]) {
      await sleep(wait);
      const n = await neighbours();
      gateway = n.gateway || gateway;
      for (const { ip, mac } of n.list) if (inNet.has(ip) && !/^(00:){5}00$|^FF:/.test(mac)) found.set(mac, ip);
    }
    const now = Date.now(), firstRun = !Object.keys(this.devices).length;
    const { names, services } = await askNames([...found.values()], me.ip);
    const resolver = new Resolver({ timeout: 1500, tries: 1 });
    if (gateway) resolver.setServers([gateway]);

    await Promise.all([...found].map(async ([mac, ip]) => {
      const d = this.devices[mac] ??= { mac, firstSeen: now, known: firstRun };
      if (d.ip !== ip) d.portsAt = 0;
      Object.assign(d, { ip, lastSeen: now, vendor: vendor(mac), self: ip === me.ip });
      const ptr = names[ip] ? null : await resolver.reverse(ip).then(r => r[0], () => null);
      const name = names[ip] || (ptr && ptr.replace(/\.(lan|local|home|homenet\.telecomitalia\.it|fritz\.box|station|home\.arpa)$/i, ''));
      if (name) d.hostname = name.slice(0, 80);
      if (services[ip]) d.services = [...services[ip]];
      if (now - (d.portsAt || 0) > PORTS_EVERY) {
        const open = await Promise.all(PORTS.map(p => portOpen(ip, p)));
        d.ports = PORTS.filter((_, i) => open[i]);
        d.portsAt = now;
      }
    }));
    Object.assign(this.status, { lastScan: Date.now(), subnet: cidr, gateway });
    saveData('devices.json', this.devices);
  }

  edit(mac, { name, type, pinned }) {
    if (!Object.hasOwn(this.devices, mac)) return false;
    const d = this.devices[mac];
    if (name !== undefined) d.customName = String(name || '').trim().slice(0, 60) || undefined;
    if (type !== undefined) d.customType = String(type || '').slice(0, 20) || undefined;
    if (pinned !== undefined) d.pinned = !!pinned;
    d.known = true;
    saveData('devices.json', this.devices);
    return true;
  }

  list({ guests = [], agents = [] } = {}) {
    const guestByMac = new Map(guests.flatMap(g => g.macs.map(m => [m, g.name])));
    const agentByMac = new Map(agents.flatMap(a => a.macs.map(m => [m, a.host])));
    const ctx = { gateway: this.status.gateway, guestMacs: guestByMac, agentMacs: agentByMac };
    const limit = this.cfg.offlineAfterMinutes * 60e3, now = Date.now();
    // Si confronta con l'ultima scansione riuscita: dopo una sospensione del PC nessuno risulta uscito per sbaglio.
    const ref = this.status.lastScan || Math.max(0, ...Object.values(this.devices).map(d => d.lastSeen));
    return Object.values(this.devices).map(d => {
      const c = d.customType ? { type: d.customType } : classify(d, ctx);
      return {
        mac: d.mac, ip: d.ip, vendor: d.vendor, hostname: d.hostname, customName: d.customName, customType: d.customType,
        name: d.customName || guestByMac.get(d.mac) || agentByMac.get(d.mac) || d.hostname || null,
        pinned: !!d.pinned, type: c.type, guess: !!c.guess, privateMac: isPrivateMac(d.mac), ports: d.ports || [], self: !!d.self,
        online: ref - d.lastSeen < limit, lastSeen: d.lastSeen, firstSeen: d.firstSeen,
        isNew: !d.known && now - d.firstSeen < 24 * 3600e3,
      };
    }).sort((a, b) => b.online - a.online || toInt(a.ip) - toInt(b.ip));
  }
}

module.exports = { Network, localInterface, portOpen, classify, subnetHosts, parseNeigh, RE_WIN, RE_LINUX };
