import './widget.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Bot, Box, Boxes, Camera, ChartNoAxesColumn, Container, Cpu, Database, Film, Gamepad2, Globe, HardDrive, House, KeyRound, Layers, Monitor, Network,
  Pin, PinOff, Printer, RefreshCw, Router, Server, Settings, Shield, Smartphone, Tablet, Tv, Wifi, Workflow, CircleHelp,
} from 'lucide-react';
import { nf, pctOf, span } from './lib.js';

// L'icona si sceglie dal nome, come farebbe una persona guardando l'elenco.
const ICONS = [
  [/home.?assistant|hass|domotic|openhab/, House], [/truenas|nas|nextcloud|samba|file|backup|pbs|immich|photo/, HardDrive], [/jellyfin|plex|emby|media|kodi|arr$/, Film],
  [/pi.?hole|adguard|firewall|opnsense|pfsense|wireguard|vpn|tailscale|crowdsec/, Shield], [/docker|portainer|podman|kube|k3s/, Layers], [/grafana|prometheus|influx|zabbix|uptime|monitor/, ChartNoAxesColumn],
  [/postgres|mysql|maria|mongo|redis|sql|db$/, Database], [/n8n|node.?red|automat/, Workflow], [/ollama|llm|webui|comfy|whisper/, Cpu], [/bot/, Bot], [/vault|auth|keycloak/, KeyRound],
  [/frigate|cam|zoneminder/, Camera], [/nginx|traefik|caddy|proxy|web|apache/, Globe], [/unifi|omada|router/, Network], [/game|minecraft|steam/, Gamepad2], [/win|desktop|pc/, Monitor],
];
const iconFor = (name, fallback) => (ICONS.find(([re]) => re.test(name.toLowerCase())) || [0, fallback])[1];
const DEVICE = { phone: Smartphone, tablet: Tablet, pc: Monitor, tv: Tv, console: Gamepad2, printer: Printer, camera: Camera, iot: House, router: Router, nas: HardDrive, proxmox: Server, vm: Boxes, unknown: CircleHelp };
const DEVICE_NAME = { phone: 'Smartphone', tablet: 'Tablet', tv: 'TV', printer: 'Stampante', proxmox: 'Proxmox', vm: 'Macchina virtuale' };

const call = (name, arg) => window.hm.call(name, arg);
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
const scale = b => { let i = 0; while (b >= 1000 && i < 5) { b /= 1024; i++; } return [b, UNITS[i]]; };
const size = b => { const [v, u] = scale(b); return `${nf(v, v < 100 && !/^K?B$/.test(u) ? 1 : 0)} ${u}`; };
// Dimensione commerciale, come sull'etichetta del disco.
const label = b => b >= 1e12 ? `${nf(b / 1e12, 1)} TB` : `${nf(b / 1e9)} GB`;
const pair = d => d?.total && d.used != null ? `${size(d.used)} / ${size(d.total)}` : null;
const tone = (p, limit) => p == null || !limit || p < limit ? '' : p >= 95 ? 'bad' : 'warn';

const WORDS = { second: 's', minute: 'min', hour: 'h', day: 'g', week: 'sett.', month: 'mesi', year: 'anni' };
const docker = t => t.replace(/ \((un)?healthy\)/, (_, u) => u ? ', con problemi' : '').replace(/^Up /, 'Attivo da ').replace(/^Exited \((\d+)\)\s*/, (_, c) => c === '0' ? 'Fermo da ' : `Fermo con errore ${c} da `)
  .replace(/ ago$/, '').replace(/Less than a second/, '1 s').replace(/About an? /, '1 ').replace(/(second|minute|hour|day|week|month|year)s?/, w => WORDS[w.replace(/s$/, '')]);

const Dot = ({ state = '', label }) => <span className={`dot ${state}`} role="img" aria-label={label} title={label} />;
function Line({ name, value, text, limit }) {
  return <div className="g"><span title={name}>{name}</span>
    <div className={`bar ${tone(value, limit)}`} role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value || 0)}>{value > 0 && <i style={{ width: `${Math.min(100, value)}%` }} />}</div>
    <span>{text ?? 'n.d.'}</span></div>;
}
const cpuText = m => m.cpu == null ? null : nf(m.cpu) + '%' + (m.cores ? ` · ${m.cores} core` : '');
function Foot({ m }) {
  const parts = [m.uptime != null && `Attivo da ${span(m.uptime)}`, m.net && `Rete ↓ ${size(m.net.rx)} ↑ ${size(m.net.tx)}`].filter(Boolean);
  return parts.length ? <p>{parts.join(' · ')}</p> : null;
}
function Gpus({ list, t }) {
  return list.map((g, i) => <div key={i}><h3>{g.name}</h3><Line name="GPU" value={g.load} text={g.load == null ? null : nf(g.load) + '%'} />
    {g.memTotal > 0 && <Line name="VRAM" value={pctOf({ used: g.memUsed, total: g.memTotal })} text={pair({ used: g.memUsed, total: g.memTotal })} />}
    {(g.temp != null || g.power != null) && <p>{[g.temp != null && `${nf(g.temp)} °C${g.temp >= t.tempC ? ', alta' : ''}`, g.power != null && `${nf(g.power)} W${g.powerMax ? ` / ${nf(g.powerMax)} W` : ''}`].filter(Boolean).join(' · ')}</p>}</div>);
}

// Dei tanti sensori mostra solo quelli con un nome comprensibile: CPU e dischi.
function temps(m) {
  const disks = m.kind === 'nas' ? m.temps : m.temps.filter(x => /nvme|drivetemp|composite|ssd|hdd/i.test(x.name));
  const hot = disks.length ? Math.max(...disks.map(x => x.c)) : null;
  return [m.temp != null && [m.kind === 'nas' ? 'Sistema' : 'CPU', m.temp], hot != null && [disks.some(x => /nvme/i.test(x.name)) ? 'NVMe' : 'Dischi', hot]].filter(Boolean);
}
const STATE = { ok: 'a posto', warn: 'da controllare', bad: 'guasto', unknown: 'non rilevato' };

function Details({ m, t, host }) {
  const tt = temps(m);
  return <>
    <Line name="CPU" value={m.cpu} text={cpuText(m)} />
    {m.ram?.total > 0 && <Line name="RAM" value={m.ramPct} text={pair(m.ram)} limit={t.ramPercent} />}
    {m.disks.filter(d => !(m.kind === 'pve' && d.name === 'Sistema' && m.disks.some(x => x.name === 'local' && Math.abs(x.total - d.total) < d.total * .02))).map((d, i) =>
      <Line key={i} name={!host && m.disks.length === 1 ? 'Disco' : d.name} value={pctOf(d)} text={pair(d)} limit={t.diskPercent} />)}
    {tt.length > 0 && <p>{tt.map(([n, c]) => <span key={n}>{n} <b>{nf(c)} °C</b></span>)}</p>}
    {m.health.length > 0 && <><p>Salute dei dischi</p>{m.health.map((h, i) => <div key={i}>
      <div className="disk"><Dot state={h.state === 'ok' ? '' : h.state} label={STATE[h.state]} /><span title={h.model}>{h.name}{h.size ? ` ${label(h.size)}` : ''}</span><span className={h.state}>{h.state === 'ok' && h.life != null ? `${nf(h.life)}% di vita` : STATE[h.state]}</span></div>
      {h.note && <p className="pending">{h.note}</p>}</div>)}</>}
    <Foot m={m} />
    {m.note && <p>{m.note}</p>}
    <Gpus list={m.gpus} t={t} />
  </>;
}

// Cosa è aperto resta memorizzato fra un avvio e l'altro.
function useOpen() {
  const [o, set] = useState(() => { try { return JSON.parse(localStorage.open || '{}'); } catch { return {}; } });
  const toggle = (id, now) => set(p => { const n = { ...p, [id]: !now }; localStorage.open = JSON.stringify(n); return n; });
  return [(id, def) => o[id] ?? def, toggle];
}

function Containers({ m, isOpen, toggle }) {
  const hostDisk = Math.max(0, ...m.disks.map(d => d.total || 0));
  return m.containers.map(c => {
    const id = `${m.id}/${c.name}`, open = isOpen(id, false), Icon = iconFor(c.name, Box);
    return <div key={id}>
      <button type="button" className={`row sub ${c.running ? '' : 'is-off'}`} aria-expanded={open} onClick={() => toggle(id, open)}><Container size={12} className="kind" /><Icon size={16} strokeWidth={1.7} /><span>{c.name}</span><Dot state={c.running ? '' : 'off'} label={c.running ? 'attivo' : 'fermo'} /></button>
      {open && <div className="info in2">{c.running && <><Line name="CPU" value={c.cpu} text={c.cpu == null ? null : nf(c.cpu) + '%' + (m.cores ? ` · ${m.cores} core` : '')} /><Line name="RAM" value={pctOf(c.ram)} text={pair(c.ram)} />
          {c.disk != null && <Line name="Disco" value={hostDisk ? c.disk / hostDisk * 100 : 0} text={size(c.disk)} />}</>}
        <p>{[docker(c.status), c.net && `Rete ↓ ${size(c.net.rx)} ↑ ${size(c.net.tx)}`].filter(Boolean).join(' · ')}</p></div>}</div>;
  });
}

function Guest({ m, t, isOpen, toggle }) {
  const open = isOpen(m.id, m.online), Kind = m.kind === 'lxc' ? Box : Monitor, Icon = iconFor(m.name, m.kind === 'lxc' ? Box : Monitor);
  return <>
    <button type="button" className={`row ${m.online ? '' : 'is-off'}`} aria-expanded={open} onClick={() => toggle(m.id, open)}><Kind size={12} className="kind" /><Icon size={18} strokeWidth={1.7} /><span>{m.name}</span><Dot state={m.online ? '' : 'off'} label={m.online ? 'attiva' : 'spenta'} /></button>
    {open && <div className="info in1">{m.online ? <Details m={m} t={t} /> : <p>Spenta{m.allocated ? `, disco assegnato ${size(m.allocated)}` : ''}</p>}</div>}
    {m.online && <Containers m={m} isOpen={isOpen} toggle={toggle} />}
  </>;
}

function Host({ m, guests, t, now, isOpen, toggle }) {
  const open = isOpen(m.id, m.online), Icon = { pve: Server, nas: HardDrive }[m.kind] || Monitor;
  return <section className="card">
    <button type="button" className="row host" aria-expanded={open} onClick={() => toggle(m.id, open)}><Icon size={14} /><span>{m.name}</span><Dot state={m.error ? 'bad' : m.online ? '' : 'off'} label={m.error ? 'non risponde' : m.online ? 'attivo' : 'spento'} /></button>
    {open && <div className="info">{m.online ? <Details m={m} t={t} host /> : <p>{m.error || (m.lastSeen ? `Spento da ${span((now - m.lastSeen) / 1000)}` : 'Non raggiungibile')}</p>}</div>}
    {m.online && <Containers m={m} isOpen={isOpen} toggle={toggle} />}
    {guests.map(g => <Guest key={g.id} m={g} t={t} isOpen={isOpen} toggle={toggle} />)}
  </section>;
}

function Home({ devices, isOpen, toggle }) {
  const on = devices.filter(d => d.online), pinned = devices.filter(d => d.pinned), all = isOpen('rete', false);
  if (!devices.length) return null;
  const list = all ? [...pinned, ...on.filter(d => !d.pinned)] : pinned.length ? pinned : on.filter(d => d.type === 'phone');
  const title = d => d.name || `${DEVICE_NAME[d.type] || 'Dispositivo'} ${d.ip.split('.').pop()}`;
  return <section className="card">
    <button type="button" className="row host" aria-expanded={all} onClick={() => toggle('rete', all)}><Wifi size={14} /><span>In casa</span><Dot label={`${on.length} connessi`} /></button>
    {list.map(d => { const Icon = DEVICE[d.type] || CircleHelp; return <button type="button" key={d.mac} className={`row ${d.online ? '' : 'is-off'}`} title={`${d.ip}, ${d.mac}`} onClick={() => call('dash', '#/dispositivi')}><Icon size={17} strokeWidth={1.7} /><span>{title(d)}</span><Dot state={d.online ? '' : 'off'} label={d.online ? 'connesso' : 'non connesso'} /></button>; })}
    <button type="button" className="more" onClick={() => toggle('rete', all)}>{all ? 'Mostra meno' : `Tutti i ${on.length} dispositivi connessi`}</button>
  </section>;
}

function Widget() {
  const [d, set] = useState(null), [busy, setBusy] = useState(false), [isOpen, toggle] = useOpen(), box = useRef(null), inner = useRef(null), head = useRef(null);
  useEffect(() => { window.hm.onData(set); }, []);
  const dark = d?.theme === 'dark';
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useLayoutEffect(() => {
    // Altezza naturale del contenuto: la finestra la segue fino al bordo dello schermo, poi scorre l'elenco.
    const o = new ResizeObserver(() => call('resize', head.current.offsetHeight + inner.current.offsetHeight + 14));
    o.observe(inner.current); o.observe(head.current);
    return () => o.disconnect();
  }, []);
  const s = d?.state, me = d?.local, t = s?.thresholds || { diskPercent: 90, ramPercent: 95, tempC: 85 };
  let list = s?.machines || [];
  if (me) {
    // I dati di questo PC arrivano direttamente dai sensori, più freschi di quelli del server.
    const own = { id: `pc:${me.host}`, kind: 'pc', name: me.host, online: true, cpu: me.cpu, cores: me.cores, ram: me.ram, ramPct: pctOf(me.ram), disks: me.disks, temp: me.cpuTemp, temps: me.temps, gpus: me.gpus, uptime: me.uptime, net: me.net, health: [], containers: me.containers };
    list = list.some(m => m.id === own.id) ? list.map(m => m.id === own.id ? own : m) : list.some(m => m.name.toLowerCase() === me.host.toLowerCase()) ? list : [...list, own];
  }
  const rank = { pve: 0, nas: 1, pc: 2 }, hosts = list.filter(m => !m.parent).sort((a, b) => rank[a.kind] - rank[b.kind] || b.online - a.online || a.name.localeCompare(b.name));
  const missing = s ? [!s.connected.proxmox && 'Proxmox', !s.connected.synology && 'Synology'].filter(Boolean) : [];
  const refresh = () => { setBusy(true); call('refresh').finally(() => setTimeout(setBusy, 500, false)); };
  return (
    <div className="w" ref={box} style={{ '--max': d?.maxHeight ? `${d.maxHeight}px` : undefined }}>
      <header className="head" ref={head}>
        <div><h1>Home Monitor</h1><p className={d?.error ? 'bad' : ''} role="status">{d?.error || (d?.updated ? `Aggiornato alle ${new Date(d.updated).toLocaleTimeString('it-IT')}` : 'Leggo i dati…')}</p></div>
        <button type="button" aria-pressed={!!d?.onTop} title={d?.onTop ? 'Non tenere in primo piano' : 'Tieni in primo piano'} aria-label="Tieni in primo piano" onClick={() => call('pin')}>{d?.onTop ? <Pin size={15} /> : <PinOff size={15} />}</button>
        <button type="button" className={busy ? 'busy' : ''} title="Aggiorna adesso" aria-label="Aggiorna adesso" onClick={refresh}><RefreshCw size={15} /></button>
        <button type="button" title="Impostazioni" aria-label="Impostazioni" onClick={() => call('dash', '#/impostazioni')}><Settings size={15} /></button>
      </header>
      <div className="cards"><div ref={inner} style={{ display: 'grid', gap: 10 }}>
        {hosts.map(m => <Host key={m.id} m={m} guests={list.filter(g => g.parent === m.id)} t={t} now={s?.now || Date.now()} isOpen={isOpen} toggle={toggle} />)}
        {missing.map(n => <button type="button" key={n} className="link" onClick={() => call('dash', '#/impostazioni')}><span>{n}</span><span>Collega</span></button>)}
        {s && <Home devices={s.devices} isOpen={isOpen} toggle={toggle} />}
      </div></div>
    </div>
  );
}
createRoot(document.getElementById('root')).render(<Widget />);
