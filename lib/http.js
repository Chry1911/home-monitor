'use strict';
const http = require('http');
const net = require('net');
const tls = require('tls');
const { loadData, saveData } = require('./store');

/*
 * Proxmox e Synology usano di solito certificati autofirmati. Invece di ignorare
 * la verifica, memorizziamo l'impronta al primo collegamento (come fa SSH) e
 * rifiutiamo il collegamento se cambia, PRIMA di inviare password o token.
 */
function checkPin(key, socket) {
  if (socket.authorized) return;
  const fp = socket.getPeerCertificate().fingerprint256;
  const pins = loadData('pins.json', {});
  if (!pins[key]) {
    pins[key] = fp;
    saveData('pins.json', pins);
  } else if (pins[key] !== fp) {
    throw new Error(`Il certificato di ${key} è cambiato. Se è previsto, elimina la riga "${key}" da data/pins.json`);
  }
}

function connect({ host, port, secure, timeout }) {
  return new Promise((resolve, reject) => {
    const s = secure
      ? tls.connect({ host, port, rejectUnauthorized: false, servername: net.isIP(host) ? undefined : host })
      : net.connect({ host, port });
    s.setTimeout(timeout, () => s.destroy(new Error(`${host}:${port} non risponde`)));
    s.on('error', reject);
    s.once(secure ? 'secureConnect' : 'connect', () => {
      try { if (secure) checkPin(`${host}:${port}`, s); } catch (e) { s.destroy(); return reject(e); }
      resolve(s);
    });
  });
}

async function request({ host, port, secure = true, path, method = 'GET', headers = {}, body, timeout = 8000 }) {
  const socket = await connect({ host, port, secure, timeout });
  return new Promise((resolve, reject) => {
    const req = http.request({
      createConnection: () => socket, host, port, path, method,
      headers: { ...headers, Connection: 'close', ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, res => {
      const parts = [];
      res.on('data', d => parts.push(d));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* risposta non JSON */ }
        resolve({ status: res.statusCode, message: res.statusMessage, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

module.exports = { request };
