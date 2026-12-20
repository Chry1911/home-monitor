import { useEffect, useRef, useState } from 'react';

export const TYPES = {
  phone: 'Smartphone', tablet: 'Tablet', pc: 'PC', tv: 'TV e streaming', console: 'Console', printer: 'Stampante', camera: 'Telecamera',
  iot: 'Domotica', router: 'Router', nas: 'NAS', proxmox: 'Proxmox', vm: 'Macchina virtuale', unknown: 'Da riconoscere',
};
export const KINDS = { pve: 'Server Proxmox', vm: 'Macchina virtuale', lxc: 'Container', pc: 'PC', nas: 'Synology' };

export const nf = (v, d = 0) => v.toLocaleString('it-IT', { maximumFractionDigits: d });
export const pctOf = d => d && d.total && d.used != null ? d.used / d.total * 100 : null;
// Unità binarie, come Windows e Proxmox: così i numeri coincidono.
export function bytes(b) {
  if (b == null) return null;
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (b >= 1024 && i < 5) { b /= 1024; i++; }
  return nf(b, b < 10 && i > 2 ? 1 : 0) + ' ' + u[i];
}
export function span(s) {
  if (s == null) return null;
  const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return d ? `${d} g ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min` : 'meno di un minuto';
}
export const ago = (t, now) => now - t < 60e3 ? 'adesso' : span((now - t) / 1000) + ' fa';
export const clock = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
export const fullest = m => [...m.disks].filter(d => d.total).sort((a, b) => pctOf(b) - pctOf(a))[0];

export async function api(url, body) {
  const r = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Home-Monitor': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
  return j;
}

export function usePoll(url, ms) {
  const [s, set] = useState({ data: null, error: null });
  const again = useRef(() => {});
  useEffect(() => {
    let live = true, timer;
    set(p => ({ ...p, error: null }));
    const go = async () => {
      clearTimeout(timer);
      try { const data = await api(url); if (live) set({ data, error: null }); }
      catch (e) { if (live) set(p => ({ ...p, error: e.message })); }
      if (live) timer = setTimeout(go, ms);
    };
    again.current = go;
    go();
    return () => { live = false; clearTimeout(timer); };
  }, [url, ms]);
  return { ...s, refresh: () => again.current() };
}

// Pagina e filtri stanno nell'indirizzo: "#/dispositivi?tipo=phone".
const parse = () => {
  const [path, q] = location.hash.slice(1).split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)) };
};
export function useRoute() {
  const [r, set] = useState(parse);
  useEffect(() => {
    const f = () => set(parse());
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return r;
}
export const href = (path, query) => {
  const q = new URLSearchParams(Object.entries(query || {}).filter(([, v]) => v)).toString();
  return '#' + path + (q ? '?' + q : '');
};
