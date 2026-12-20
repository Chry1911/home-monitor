'use strict';
const { request } = require('./http');

const SKIP_FS = /^(squashfs|tmpfs|devtmpfs|overlay|iso9660|udf|cdfs)$/i;

function parseFsinfo(list) {
  const seen = new Set();
  return (list || []).filter(f => {
    if (!f['total-bytes'] || SKIP_FS.test(f.type) || seen.has(f.name)) return false;
    seen.add(f.name);
    return true;
  }).map(f => ({ name: f.mountpoint, used: f['used-bytes'], total: f['total-bytes'] }));
}

// Leggere lo SMART può svegliare i dischi: lo facciamo ogni mezz'ora e senza far aspettare il resto.
const HEALTH_MS = 30 * 60e3;
const healthCache = new Map();
function health(key, get, node) {
  let c = healthCache.get(key);
  if (!c) healthCache.set(key, c = { at: 0, list: [] });
  if (Date.now() - c.at > HEALTH_MS) {
    c.at = Date.now();
    readHealth(get, node).then(l => { c.list = l; }, () => { c.at = Date.now() - HEALTH_MS + 120e3; });
  }
  return c.list;
}
async function readHealth(get, node) {
  const disks = await get(`/nodes/${node}/disks/list`) || [];
  return Promise.all(disks.map(async d => {
    const smart = d.type === 'nvme' ? null : await get(`/nodes/${node}/disks/smart?disk=${encodeURIComponent(d.devpath)}`).catch(() => null);
    return parseHealth(d, smart && smart.attributes);
  }));
}
function parseHealth(d, attributes) {
  const raw = id => { const a = (attributes || []).find(x => +x.id === id); return a ? parseInt(a.raw, 10) || 0 : 0; };
  const notes = [];
  if (raw(197)) notes.push(`${raw(197)} settori in attesa`);
  if (raw(198)) notes.push(`${raw(198)} settori illeggibili`);
  if (raw(5)) notes.push(`${raw(5)} settori sostituiti`);
  const known = /^(PASSED|OK)$/i.test(d.health || ''), failed = /FAIL/i.test(d.health || '');
  const life = d.wearout !== 'N/A' && d.wearout != null && isFinite(d.wearout) ? +d.wearout : null;
  return {
    name: `${{ nvme: 'NVMe', ssd: 'SSD', hdd: 'HDD', usb: 'USB' }[d.type] || 'Disco'}`, size: +d.size || null, model: d.model || '', life,
    state: failed ? 'bad' : notes.length || (life !== null && life <= 10) ? 'warn' : known || life !== null ? 'ok' : 'unknown', note: notes.join(', ') || null,
  };
}

async function collect(cfg) {
  const get = async path => {
    const r = await request({
      host: cfg.host, port: cfg.port || 8006, path: '/api2/json' + path,
      headers: { Authorization: `PVEAPIToken=${cfg.tokenId}=${cfg.tokenSecret}` },
    });
    if (r.status !== 200) {
      const e = new Error(r.status === 401 ? 'Token Proxmox non valido (tokenId o tokenSecret)' : `Proxmox: ${r.status} ${r.message}`);
      e.status = r.status;
      throw e;
    }
    return r.json && r.json.data;
  };

  const res = await get('/cluster/resources') || [];
  const nodes = res.filter(r => r.type === 'node');
  if (!nodes.length || nodes.every(n => n.status === 'online' && n.maxmem == null)) {
    throw new Error('Il token funziona ma non ha permessi: assegna il ruolo PVEAuditor su "/" (vedi README)');
  }

  const out = { nodes: [], guests: [], storages: [] };
  await Promise.all(nodes.map(async n => {
    const st = n.status === 'online' ? await get(`/nodes/${n.node}/status`).catch(() => null) : null;
    out.nodes.push({
      name: n.node, online: n.status === 'online', cpu: n.cpu == null ? null : n.cpu * 100, cores: n.maxcpu,
      ram: { used: n.mem, total: n.maxmem }, disk: { used: n.disk, total: n.maxdisk }, uptime: n.uptime,
      version: st && st.pveversion, health: n.status === 'online' ? health(`${cfg.host}/${n.node}`, get, n.node) : [], cpuModel: st && st.cpuinfo && st.cpuinfo.model,
    });
  }));

  await Promise.all(res.filter(r => (r.type === 'qemu' || r.type === 'lxc') && !r.template).map(async g => {
    const running = g.status === 'running';
    const base = `/nodes/${g.node}/${g.type}/${g.vmid}`;
    const guest = {
      id: g.vmid, name: g.name || String(g.vmid), type: g.type, node: g.node, running,
      cpu: running ? (g.cpu || 0) * 100 : null, cores: g.maxcpu,
      ram: { used: running ? g.mem : null, total: g.maxmem }, uptime: g.uptime,
      diskAllocated: g.maxdisk, net: running && g.netin != null ? { rx: g.netin, tx: g.netout } : null, disks: [], diskNote: null, macs: [],
    };
    const config = await get(`${base}/config`).catch(() => null);
    for (const [k, v] of Object.entries(config || {})) {
      const m = /^net\d+$/.test(k) && /([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i.exec(v);
      if (m) guest.macs.push(m[1].toUpperCase());
    }
    if (g.type === 'lxc') {
      if (running && g.maxdisk) guest.disks = [{ name: '/', used: g.disk, total: g.maxdisk }];
    } else if (running) {
      // Per le VM Proxmox conosce solo la dimensione del disco: lo spazio usato lo dice il guest agent.
      try {
        const fs = await get(`${base}/agent/get-fsinfo`);
        guest.disks = parseFsinfo(fs && fs.result);
        if (!guest.disks.length) guest.diskNote = 'Il guest agent non riporta lo spazio usato';
      } catch (e) {
        guest.diskNote = e.status === 403
          ? 'Il token non può leggere il guest agent (vedi README)'
          : 'Spazio usato non disponibile: installa e abilita qemu-guest-agent nella VM';
      }
    }
    out.guests.push(guest);
  }));

  const seen = new Set();
  for (const s of res.filter(r => r.type === 'storage' && r.maxdisk)) {
    const key = s.shared ? s.storage : `${s.node}/${s.storage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.storages.push({ name: s.storage, node: s.node, used: s.disk, total: s.maxdisk });
  }
  out.nodes.sort((a, b) => a.name.localeCompare(b.name));
  out.guests.sort((a, b) => a.id - b.id);
  out.storages.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

module.exports = { collect, parseFsinfo, parseHealth };
