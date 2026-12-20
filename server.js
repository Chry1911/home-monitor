'use strict';
// Avvio senza finestra, per esempio in un container su Proxmox.
const { createHub } = require('./lib/hub');
(async () => {
  const hub = createHub();
  const port = await hub.start();
  console.log(`Home Monitor attivo: http://localhost:${port}`);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { hub.stop(); process.exit(0); });
})().catch(e => { console.error(e.message); process.exit(1); });
