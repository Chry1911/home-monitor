'use strict';
const { pct } = require('./machines');

function alerts({ machines, proxmox, synology, devices, network }, t) {
  const out = [];
  const add = (level, where, text, machine) => out.push({ level, where, text, machine });
  for (const p of proxmox) if (p.error) add('critical', p.name, p.error);
  for (const m of machines) {
    if (m.kind === 'pve' && !m.online && !m.error) add('critical', m.name, 'Nodo non raggiungibile', m.id);
    if (m.error && m.kind === 'nas') add('critical', m.name, m.error, m.id);
    if (!m.online) continue;
    for (const d of m.disks) {
      const p = pct(d);
      if (p !== null && p >= t.diskPercent) add(p >= 95 ? 'critical' : 'warning', m.name, `${d.name} pieno al ${Math.round(p)}%`, m.id);
    }
    if (m.ramPct >= t.ramPercent) add('warning', m.name, `RAM al ${Math.round(m.ramPct)}%`, m.id);
    if (m.temp >= t.tempC) add('warning', m.name, `CPU a ${Math.round(m.temp)} °C`, m.id);
    if (m.kind === 'pve') for (const h of m.health) if (h.state === 'bad' || h.state === 'warn') add(h.state === 'bad' ? 'critical' : 'warning', m.name, `${h.name}${h.model ? ' ' + h.model : ''}: ${h.note || (h.state === 'bad' ? 'SMART segnala un guasto' : `vita residua ${h.life}%`)}`, m.id);
    for (const g of m.gpus) if (g.temp >= t.tempC) add('warning', m.name, `GPU a ${Math.round(g.temp)} °C`, m.id);
  }
  for (const n of synology) {
    for (const v of n.volumes || []) if (v.status && !/^(normal|background|data_scrubbing)/.test(v.status)) add('critical', n.name, `${v.name}: stato ${v.status}`, `nas:${n.host}`);
    for (const d of n.disks || []) {
      if (d.temp >= t.diskTempC) add('warning', n.name, `${d.name} a ${d.temp} °C`, `nas:${n.host}`);
      if (d.status && !/^(normal|not_use)$/.test(d.status)) add('critical', n.name, `${d.name}: stato ${d.status}`, `nas:${n.host}`);
    }
  }
  for (const d of devices) if (d.isNew && d.online) add('info', d.name || d.ip, 'Nuovo dispositivo in rete');
  // Un solo tentativo fallito è normale, per esempio al risveglio dalla sospensione.
  if (network.failures >= 3) add('warning', 'Rete', `Scansione non riuscita: ${network.error}`);
  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
module.exports = { alerts };
