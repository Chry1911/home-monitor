'use strict';
// Scarica l'elenco ufficiale IEEE dei produttori di schede di rete.
const fs = require('fs');
const path = require('path');
const { DATA } = require('../lib/store');
(async () => {
  const r = await fetch('https://standards-oui.ieee.org/oui/oui.txt');
  const text = r.ok ? await r.text() : '';
  if (!/\(base 16\)/.test(text)) throw new Error(`Download non riuscito (HTTP ${r.status})`);
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'oui.txt'), text);
  console.log('Elenco produttori aggiornato. Riavvia il server.');
})().catch(e => { console.error(e.message); process.exit(1); });
