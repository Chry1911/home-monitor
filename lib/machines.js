'use strict';
// Riunisce nodi, VM, PC e NAS in un unico elenco con la stessa forma.
const pct = r => r && r.total && r.used != null ? r.used / r.total * 100 : null;

function fromAgent(a) {
  return { os: a.os, model: a.cpuModel, temp: a.cpuTemp, temps: a.temps, gpus: a.gpus, containers: a.containers || [], agent: true };
}

function machines({ proxmox, pcs, synology }) {
  const out = [], used = new Set();
  const agentFor = (name, macs = []) => {
    const a = pcs.find(p => p.online && !used.has(p.host) && (p.macs.some(m => macs.includes(m)) || (name && p.host.toLowerCase() === name.toLowerCase())));
    if (a) used.add(a.host);
    return a;
  };
  for (const p of proxmox) {
    for (const n of p.nodes || []) {
      const a = agentFor(n.name);
      const id = `pve:${n.name}`;
      out.push({
        id, kind: 'pve', name: n.name, online: n.online && !p.error, cpu: n.cpu, cores: n.cores, ram: n.ram, uptime: n.uptime,
        model: n.cpuModel, os: n.version ? `Proxmox VE ${n.version.split('/')[1] || ''}`.trim() : 'Proxmox VE', temp: null, temps: [], gpus: [],
        disks: [{ name: 'Sistema', ...n.disk }, ...p.storages.filter(s => s.node === n.name).map(s => ({ name: s.name, used: s.used, total: s.total }))],
        ...(a ? { temp: a.cpuTemp, temps: a.temps, gpus: a.gpus, containers: a.containers || [], net: a.net, agent: true } : {}), health: n.health || [], error: p.error, updated: p.updated,
      });
      for (const g of p.guests.filter(x => x.node === n.name)) {
        const ga = g.running ? agentFor(null, g.macs) : null;
        out.push({
          id: `${g.type === 'lxc' ? 'lxc' : 'vm'}:${g.id}`, kind: g.type === 'lxc' ? 'lxc' : 'vm', parent: id, name: g.name, vmid: g.id,
          online: g.running && !p.error, cpu: g.cpu, cores: g.cores, ram: g.ram, uptime: g.running ? g.uptime : null, allocated: g.diskAllocated, net: g.net,
          temps: [], gpus: [], temp: null, ...(ga ? fromAgent(ga) : {}), disks: g.disks.length ? g.disks : ga ? ga.disks : [],
          note: ga ? null : g.diskNote,
        });
      }
    }
  }
  for (const n of synology) {
    out.push({
      id: `nas:${n.host}`, kind: 'nas', name: n.name, online: !n.error && !!n.volumes, cpu: n.cpu ?? null, ram: n.ram || null, uptime: n.uptime,
      model: n.model, os: n.version, temp: n.temp ?? null, gpus: [], note: n.note, error: n.error, updated: n.updated,
      disks: (n.volumes || []).map(v => ({ name: v.name, used: v.used, total: v.total })),
      health: (n.disks || []).map(d => ({ name: d.name, size: d.total, model: d.model, life: null, state: !d.status || d.status === 'normal' ? 'ok' : 'warn', note: !d.status || d.status === 'normal' ? null : `stato ${d.status}` })),
      temps: (n.disks || []).filter(d => d.temp).map(d => ({ name: d.name, c: d.temp })),
    });
  }
  for (const a of pcs) {
    if (used.has(a.host)) continue;
    out.push({ id: `pc:${a.host}`, kind: 'pc', name: a.host, online: a.online, cpu: a.online ? a.cpu : null, ram: a.ram, uptime: a.online ? a.uptime : null, disks: a.disks, lastSeen: a.lastSeen, cores: a.cores, net: a.net, ...fromAgent(a), macs: a.macs });
  }
  for (const m of out) { m.ramPct = pct(m.ram); m.health ??= []; m.containers ??= []; m.net ??= null; }
  return out;
}
module.exports = { machines, pct };
