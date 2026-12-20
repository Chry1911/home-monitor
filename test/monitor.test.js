'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.HM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-'));
process.env.HM_CONFIG = path.join(process.env.HM_DATA, 'config.json');
test.after(() => fs.rmSync(process.env.HM_DATA, { recursive: true, force: true }));

const { Synology } = require('../lib/synology');
const { parseFsinfo, parseHealth } = require('../lib/proxmox');
const { Network, subnetHosts, classify, parseNeigh, RE_WIN, RE_LINUX } = require('../lib/network');
const { encodeQuery, decodePtr, decodeNbstat } = require('../lib/dns');
const { clean, size } = require('../lib/agents');
const { alerts } = require('../lib/alerts');
const { machines } = require('../lib/machines');
const { History } = require('../lib/history');

async function fakeNas(handler) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', d => b += d).on('end', () => {
      const p = Object.fromEntries(new URLSearchParams(b));
      calls.push(p);
      res.end(JSON.stringify(p.api === 'SYNO.API.Info' ? { success: true, data: { 'SYNO.API.Auth': { path: 'entry.cgi', maxVersion: 7 } } } : handler(p)));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, calls, nas: new Synology({ host: '127.0.0.1', port: srv.address().port, https: false, user: 'u', password: 'p' }) };
}

test('Synology: dati completi da amministratore e sessione scaduta rinnovata', async () => {
  let logins = 0;
  const { srv, nas } = await fakeNas(p => {
    if (p.method === 'login') return { success: true, data: { sid: 's' + ++logins } };
    if (p._sid === 's1') return { success: false, error: { code: 119 } };
    if (p.api === 'SYNO.Storage.CGI.Storage') return { success: true, data: { volumes: [{ vol_path: '/volume1', status: 'normal', size: { used: '25', total: '100' } }], disks: [{ name: 'Drive 1', temp: 38, status: 'normal' }] } };
    if (p.api === 'SYNO.Core.System.Utilization') return { success: true, data: { cpu: { user_load: 5, system_load: 3, other_load: 2 }, memory: { memory_size: 1024, real_usage: 50 } } };
    return { success: true, data: { model: 'DS220+' } };
  });
  const r = await nas.collect();
  srv.close();
  assert.equal(logins, 2);
  assert.deepEqual(r.volumes, [{ name: '/volume1', status: 'normal', used: 25, total: 100 }]);
  assert.equal(r.disks[0].temp, 38);
  assert.equal(r.cpu, 10);
  assert.equal(r.ram.used, 524288);
});

test('Synology: utente normale ottiene lo spazio dalle cartelle condivise', async () => {
  const { srv, nas } = await fakeNas(p => {
    if (p.method === 'login') return { success: true, data: { sid: 'x' } };
    if (p.api === 'SYNO.FileStation.List') return { success: true, data: { shares: [{ path: '/foto', additional: { real_path: '/volume1/foto', volume_status: { totalspace: 100, freespace: 40 } } }] } };
    return { success: false, error: { code: 105 } };
  });
  const r = await nas.collect();
  srv.close();
  assert.equal(r.volumes[0].name, '/volume1');
  assert.equal(r.volumes[0].used, 60);
  assert.match(r.note, /amministratore/);
});

test('Synology: dopo una password errata non insiste', async () => {
  const { srv, nas, calls } = await fakeNas(() => ({ success: false, error: { code: 400 } }));
  await assert.rejects(nas.collect(), /password errati/);
  await assert.rejects(nas.collect(), /password errati/);
  srv.close();
  assert.equal(calls.filter(c => c.method === 'login').length, 1);
});

test('Proxmox: filesystem del guest agent', () => {
  const r = parseFsinfo([
    { name: 'sda1', mountpoint: '/', type: 'ext4', 'total-bytes': 100, 'used-bytes': 30 },
    { name: 'sda1', mountpoint: '/var/snap', type: 'ext4', 'total-bytes': 100, 'used-bytes': 30 },
    { name: 'loop0', mountpoint: '/snap/x', type: 'squashfs', 'total-bytes': 5, 'used-bytes': 5 },
    { name: 'sr0', mountpoint: 'D:\\', type: 'CDFS' }]);
  assert.deepEqual(r, [{ name: '/', used: 30, total: 100 }]);
});

test('Proxmox: salute dei dischi', () => {
  const ssd = parseHealth({ type: 'ssd', size: 512e9, health: 'PASSED', wearout: 97 }, []);
  assert.deepEqual([ssd.state, ssd.life, ssd.note], ['ok', 97, null]);
  const hdd = parseHealth({ type: 'hdd', size: 1e12, health: 'PASSED', wearout: 'N/A' }, [{ id: '197', raw: '8' }, { id: '  5', raw: '0' }]);
  assert.deepEqual([hdd.state, hdd.life, hdd.note], ['warn', null, '8 settori in attesa']);
  assert.equal(parseHealth({ type: 'hdd', health: 'FAILED!' }, null).state, 'bad');
  assert.equal(parseHealth({ type: 'usb', health: 'UNKNOWN', wearout: 'N/A' }, null).state, 'unknown');
});

test('Docker: dimensioni e container', () => {
  assert.deepEqual(['412MiB', '1.3GB', '820kB', '0B', 'x'].map(size), [432013312, 1300000000, 820000, 0, null]);
  const c = clean({ host: 'd', containers: [{ name: 'nextcloud', state: 'running', cpu: 12, mem: '412MiB / 8GiB', net: '820MB / 3.4GB', disk: '1.4GB' }, { name: 'fermo', state: 'exited', cpu: null, mem: '', net: '' }] }).containers;
  assert.equal(c[0].ram.total, 8589934592);
  assert.equal(c[0].disk, 1.4e9);
  assert.deepEqual(c[0].net, { rx: 820e6, tx: 3.4e9 });
  assert.deepEqual([c[1].running, c[1].net], [false, null]);
});

test('Rete: sottorete, vicini e classificazione', () => {
  const h = subnetHosts('192.168.1.77/24');
  assert.deepEqual([h.length, h[0], h[253]], [254, '192.168.1.1', '192.168.1.254']);
  assert.throws(() => subnetHosts('10.0.0.0/8'));
  assert.deepEqual(parseNeigh('gw 192.168.1.1\r\n192.168.1.8 02-00-00-00-00-08\r\n', RE_WIN), { gateway: '192.168.1.1', list: [{ ip: '192.168.1.8', mac: '02:00:00:00:00:08' }] });
  assert.equal(parseNeigh('10.0.0.2 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE\n10.0.0.3 dev eth0 lladdr aa:bb:cc:dd:ee:00 STALE', RE_LINUX).list.length, 1);
  assert.equal(classify({ mac: '00:11:32:00:00:01', vendor: 'Synology' }).type, 'nas');
  assert.equal(classify({ mac: '00:00:00:00:00:01', hostname: 'iPhone-di-Anna' }).type, 'phone');
  assert.deepEqual(classify({ mac: '52:00:00:00:00:01' }), { type: 'phone', guess: true });
  assert.equal(classify({ mac: '52:00:00:00:00:01', ports: [22, 80] }).type, 'unknown');
  assert.equal(classify({ mac: '00:00:00:00:00:01', hostname: 'PS5-ABC123' }).type, 'console');
});

test('DNS e NetBIOS: lettura dei nomi', () => {
  const q = encodeQuery(['8.1.168.192.in-addr.arpa']);
  const t = Buffer.from('\x06iPhone\x05local\x00', 'latin1');
  const rr = Buffer.concat([Buffer.from([0xc0, 12, 0, 12, 0x80, 1, 0, 0, 0, 10, 0, t.length]), t]);
  q.writeUInt16BE(1, 6);
  assert.deepEqual(decodePtr(Buffer.concat([q, rr])), [{ name: '8.1.168.192.in-addr.arpa', target: 'iPhone.local' }]);
  const nb = Buffer.concat([Buffer.alloc(56), Buffer.from([1]), Buffer.from('SALOTTO-PC     \x00\x04\x00', 'latin1')]);
  assert.equal(decodeNbstat(nb), 'SALOTTO-PC');
  assert.throws(() => decodePtr(Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12])));
});

test('Agente: valori non validi scartati', () => {
  assert.equal(clean({}), null);
  const a = clean({ host: 'pc', cpu: 'x', temps: [{ name: 'CPU Package', c: 60 }, { name: 'GPU CPUlike', c: 90 }, { name: 'rotto', c: -50 }], disks: { name: 'C:', used: 1, total: 2 } });
  assert.deepEqual([a.cpu, a.cpuTemp, a.temps.length, a.disks.length], [null, 60, 2, 1]);
});

const T = { diskPercent: 90, ramPercent: 95, tempC: 85, diskTempC: 55 };
const agent = o => clean({ cpu: 5, ram: { used: 1, total: 2 }, disks: [{ name: 'C:', used: 96, total: 100 }], temps: [{ name: 'CPU', c: 90 }], ...o });

test('Macchine: agenti uniti a nodo e VM, senza doppioni', () => {
  const G = { type: 'qemu', node: 'pve', running: true, cpu: 1, ram: { used: 1, total: 2 }, disks: [], macs: ['AA:AA:AA:AA:AA:AA'], id: 100, name: 'casa', diskNote: 'x' };
  const list = machines({
    proxmox: [{ name: 'P', nodes: [{ name: 'pve', online: true, ram: {}, disk: { used: 1, total: 10 } }], guests: [G], storages: [] }], synology: [],
    pcs: [agent({ host: 'PVE' }), agent({ host: 'altro', macs: ['aa-aa-aa-aa-aa-aa'] }), agent({ host: 'fisso' })].map(a => ({ ...a, online: true })),
  });
  assert.deepEqual(list.map(m => m.id), ['pve:pve', 'vm:100', 'pc:fisso']);
  assert.equal(list[0].temp, 90);
  assert.equal(list[1].disks[0].name, 'C:');
  assert.equal(list[1].note, null);
});

test('Avvisi: soglie e ordine di gravità', () => {
  const pcs = [{ ...agent({ host: 'pc' }), online: true }, { ...agent({ host: 'spento' }), online: false }];
  const s = { proxmox: [], synology: [], pcs, devices: [], network: {} };
  const r = alerts({ ...s, machines: machines(s) }, T);
  assert.deepEqual(r.map(x => [x.where, x.level]), [['pc', 'critical'], ['pc', 'warning']]);
});

test('Rete: dopo una sospensione i dispositivi restano connessi fino alla scansione', () => {
  const n = new Network({ offlineAfterMinutes: 5 }), old = Date.now() - 3600e3;
  n.devices = { A: { mac: '00:00:00:00:00:01', ip: '10.0.0.1', lastSeen: old }, B: { mac: '00:00:00:00:00:02', ip: '10.0.0.2', lastSeen: old - 600e3 } };
  assert.deepEqual(n.list().map(d => d.online), [true, false]);
  n.status.lastScan = Date.now();
  assert.deepEqual(n.list().map(d => d.online), [false, false]);
});

test('Storico: medie, buchi e durata massima', () => {
  const h = new History(), t0 = 1.8e12;
  h.add('a', { cpu: 10 }, t0); h.add('a', { cpu: 20 }, t0 + 10e3); h.add('a', { cpu: 50 }, t0 + 90e3);
  const r = h.read('a', 'hour', ['cpu'], t0 + 90e3);
  assert.deepEqual(r.cpu.slice(-4), [15, null, null, 50]);
  for (let i = 0; i < 500; i++) h.add('a', { cpu: 1 }, t0 + i * 30e3);
  assert.equal(h.series.get('a').hour.length, 120);
  assert.equal(h.read('nessuno').cpu.length, 120);
});

test('Hub: impostazioni protette, abbinamento con codice a uso singolo', async () => {
  const store = require('../lib/store');
  store.saveConfig({ ...store.loadConfig(), port: 0, bind: '127.0.0.1', network: { subnet: '192.0.2.0/30', scanSeconds: 999, offlineAfterMinutes: 5 } });
  const { createHub } = require('../lib/hub');
  const hub = createHub(), port = await hub.start();
  const call = (url, { host, body, headers } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method: body ? 'POST' : 'GET', headers: { Host: host || 'localhost', 'X-Home-Monitor': '1', ...headers } }, res => {
      let b = ''; res.on('data', d => b += d).on('end', () => resolve({ status: res.statusCode, json: JSON.parse(b) }));
    });
    req.on('error', reject).end(body && JSON.stringify(body));
  });
  try {
    assert.equal((await call('/api/settings')).status, 200);
    assert.equal((await call('/api/settings', { host: 'sito-esterno.example' })).status, 403);
    assert.equal((await call('/api/pair/start', { host: '192.168.1.5:8088', body: {} })).status, 403);
    assert.equal((await call('/api/scan', { body: {}, headers: { 'X-Home-Monitor': '0' } })).status, 403);
    const { code } = (await call('/api/pair/start', { body: {} })).json;
    assert.equal((await call('/api/pair', { body: { code: 'no' } })).status, 400);
    const token = (await call('/api/pair', { body: { code } })).json.token;
    assert.equal(token, hub.token);
    assert.equal((await call('/api/pair', { body: { code } })).status, 400);
    assert.equal((await call('/api/agent', { body: { host: 'pc' }, headers: { 'X-Agent-Token': token } })).status, 200);
    assert.equal((await call('/api/state')).json.machines[0].id, 'pc:pc');
    const bad = await call('/api/settings/proxmox', { body: { host: '127.0.0.1', port: 1, tokenId: 'a', tokenSecret: 'b' } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /rifiuta/);
    assert.equal((await call('/../config.json')).status, 404);
  } finally { hub.stop(); }
});
