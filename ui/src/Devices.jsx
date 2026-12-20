import { useState } from 'react';
import { ago, api, href, TYPES } from './lib.js';
import { Button } from './parts.jsx';

function Device({ d, s, refresh }) {
  const [name, setName] = useState(null), [err, setErr] = useState('');
  const save = patch => api('/api/device', { mac: d.mac, ...patch }).then(() => { setErr(''); refresh(); }, e => setErr(e.message));
  const commit = () => { if (name !== null && name !== (d.customName || '')) save({ name }); setName(null); };
  const label = d.name || d.vendor || 'Senza nome';
  return (
    <tr className={d.online ? '' : 'off'}>
      <td className="c-pin"><button type="button" className="pin" aria-pressed={d.pinned} aria-label={`Metti in evidenza ${label}`} title="Metti in evidenza nella panoramica e nel widget" onClick={() => save({ pinned: !d.pinned })}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.6l1.95 4 4.4.6-3.2 3.1.77 4.4L8 11.6l-3.92 2.1.77-4.4-3.2-3.1 4.4-.6z" /></svg></button></td>
      <th scope="row">{name === null
        ? <button type="button" className={`name ${d.name ? '' : 'dim'}`} title="Cambia nome" onClick={() => setName(d.customName || d.name || '')}>{label}</button>
        : <input autoFocus aria-label="Nome del dispositivo" name="nome" autoComplete="off" maxLength={60} value={name} onChange={e => setName(e.target.value)} onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setName(null); }} />}
        <small>{err ? <span className="is-bad">{err}</span> : d.isNew ? 'mai visto prima' : d.self ? 'questo è il server' : ''}</small></th>
      <td><select aria-label={`Tipo di ${label}`} name="tipo" value={d.customType || ''} onChange={e => save({ type: e.target.value })}>
        <option value="">{TYPES[d.customType ? 'unknown' : d.type] && !d.customType ? TYPES[d.type] + (d.guess ? ', forse' : '') : 'Riconosci da solo'}</option>
        {Object.entries(TYPES).filter(([k]) => d.customType || k !== d.type || d.guess).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
      <td className="measured">{d.ip}</td>
      <td className="c-mac"><span className="measured">{d.mac}</span><small>{d.vendor || (d.privateMac ? 'indirizzo casuale' : '')}</small></td>
      <td>{d.online ? 'Connesso' : `Visto ${ago(d.lastSeen, s.now)}`}</td>
    </tr>
  );
}

export default function Devices({ s, refresh, query }) {
  const { tipo, q = '', tutti } = query;
  const go = patch => { history.replaceState(null, '', href('/dispositivi', { tipo, q, tutti, ...patch })); dispatchEvent(new HashChangeEvent('hashchange')); };
  const base = s.devices.filter(d => tutti || d.online), types = Object.keys(TYPES).filter(t => base.some(d => d.type === t) || t === tipo);
  const rows = base.filter(d => (!tipo || d.type === tipo) && (!q || [d.name, d.ip, d.mac, d.vendor, d.hostname].some(v => v?.toLowerCase().includes(q.toLowerCase()))));
  const online = s.devices.filter(d => d.online).length;
  return (
    <>
      <section className="headline"><h1>{online} dispositivi connessi</h1><p>Tocca un nome per cambiarlo. La stella mette il dispositivo in evidenza nel widget.</p></section>
      <section className="panel">
        <div className="filters">
          <input type="search" name="cerca" autoComplete="off" aria-label="Cerca un dispositivo" placeholder="Nome, IP o MAC" value={q} onChange={e => go({ q: e.target.value })} />
          <select name="filtro" aria-label="Filtra per tipo" value={tipo || ''} onChange={e => go({ tipo: e.target.value })}><option value="">Tutti i tipi</option>{types.map(t => <option key={t} value={t}>{TYPES[t]}</option>)}</select>
          <label className="check"><input type="checkbox" name="tutti" checked={!!tutti} onChange={e => go({ tutti: e.target.checked ? '1' : '' })} /> Anche disconnessi</label>
          <Button className="push" disabled={s.network.scanning} onClick={() => api('/api/scan', {}).then(refresh, () => {})}>{s.network.scanning ? 'Controllo in corso…' : 'Controlla adesso'}</Button>
        </div>
        {rows.length ? <div className="scroll"><table className="devices"><thead><tr><th><span className="visually-hidden">In evidenza</span></th><th>Nome</th><th>Tipo</th><th>IP</th><th className="c-mac">MAC</th><th>Stato</th></tr></thead>
          <tbody>{rows.map(d => <Device key={d.mac} d={d} s={s} refresh={refresh} />)}</tbody></table></div>
          : <p className="pad dim">{s.network.lastScan ? 'Nessun dispositivo corrisponde ai filtri.' : 'Prima scansione in corso, servono circa 15 secondi.'}</p>}
      </section>
    </>
  );
}
