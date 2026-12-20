'use strict';
const fs = require('fs');
const path = require('path');
const { DATA } = require('./store');

// Elenco minimo; "npm run vendors" scarica quello completo IEEE in data/oui.txt.
const BUILTIN = {
  Synology: '001132 9009D0', Proxmox: 'BC2411', QEMU: '525400', VMware: '005056 000C29', 'Hyper-V': '00155D',
  'Raspberry Pi': 'B827EB DCA632 E45F01 D83ADD 2CCF67 28CDC1',
  Espressif: '240AC4 30AEA4 A4CF12 84F3EB 2462AB 3C71BF', QNAP: '245EBE 00089B',
};
let full = null;

function load() {
  full = new Map();
  for (const [name, list] of Object.entries(BUILTIN)) for (const p of list.split(' ')) full.set(p, name);
  let text;
  try { text = fs.readFileSync(path.join(DATA, 'oui.txt'), 'utf8'); } catch { return; }
  for (const m of text.matchAll(/^([0-9A-F]{6})\s+\(base 16\)\s+(.+?)\s*$/gm)) if (!full.has(m[1])) full.set(m[1], m[2]);
}

// Bit "locally administered": telefoni e PC moderni usano un MAC casuale per ogni rete Wi-Fi.
const isPrivateMac = mac => (parseInt(mac.slice(0, 2), 16) & 2) === 2;
function vendor(mac) {
  if (!full) load();
  return full.get(mac.replace(/:/g, '').slice(0, 6)) || null;
}
module.exports = { vendor, isPrivateMac };
