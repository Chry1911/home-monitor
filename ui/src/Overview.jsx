import { useState } from 'react';
import { ago, bytes, clock, fullest, href, KINDS, nf, pctOf, TYPES } from './lib.js';
import { Bar, DiskBar, hover, Trace, Val } from './parts.jsx';

const RANK = { pve: 0, nas: 2, pc: 1 };
function ordered(list) {
  const roots = list.filter(m => !m.parent).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.online - a.online || a.name.localeCompare(b.name));
  return roots.flatMap(r => [r, ...list.filter(m => m.parent === r.id)]);
}

function Headline({ alerts, machines }) {
  const todo = alerts.filter(a => a.level !== 'info'), news = alerts.filter(a => a.level === 'info');
  const on = machines.filter(m => m.online).length;
  return (
    <section className="headline">
      <h1>{todo.length === 0 ? 'Tutto regolare' : todo.length === 1 ? 'Una cosa da guardare' : `${todo.length} cose da guardare`}</h1>
      {todo.length === 0 && <p>{machines.length === 0 ? 'Nessuna macchina collegata per ora.' : on === 1 ? 'Una macchina accesa, nessuna soglia superata.' : `${on} macchine accese, nessuna soglia superata.`}</p>}
      {alerts.length > 0 && <ul className="notes">
        {todo.map((a, i) => <li key={i} className="is-bad"><b>{a.machine ? <a href={href('/macchina/' + encodeURIComponent(a.machine))}>{a.where}</a> : a.where}</b><span>{a.text}</span></li>)}
        {news.length > 0 && <li><b>{news.length === 1 ? news[0].where : `${news.length} dispositivi nuovi`}</b><span><a href={href('/dispositivi')}>{news.length === 1 ? 'mai visto prima in rete' : 'mai visti prima in rete'}</a></span></li>}
      </ul>}
    </section>
  );
}

function Row({ m, s, at, setAt }) {
  const t = s.thresholds, disk = fullest(m), cpu = at == null ? m.cpu : m.trace[at];
  return (
    <tr className={`${m.parent ? 'child' : ''} ${m.online ? '' : 'off'}`}>
      <th scope="row">
        <a href={href('/macchina/' + encodeURIComponent(m.id))}>{m.name}</a>
        <small>{m.online ? KINDS[m.kind] : m.error ? 'Non risponde' : m.lastSeen ? `Spento, visto ${ago(m.lastSeen, s.now)}` : 'Spenta'}</small>
      </th>
      <td className="c-trace" {...hover(m.trace.length, setAt)}><Trace values={m.trace} at={at} /></td>
      <td className="c-num" data-label="CPU">{m.online || at != null ? <Val>{cpu == null ? null : nf(cpu) + '%'}</Val> : null}</td>
      <td className="c-ram" data-label="RAM">{m.online && (m.ramPct == null ? <Val /> : <><Val bad={m.ramPct >= t.ramPercent}>{`${bytes(m.ram.used)} di ${bytes(m.ram.total)}`}</Val><Bar value={m.ramPct} limit={t.ramPercent} label={`RAM di ${m.name}`} /></>)}</td>
      <td className="c-disk" data-label="Spazio libero">{m.online && (disk ? <><Val bad={pctOf(disk) >= t.diskPercent}>{bytes(disk.total - disk.used)}</Val><DiskBar disk={disk} limit={t.diskPercent} /></> : <Val />)}</td>
      <td className="c-num" data-label="Temperatura">{m.online && <Val bad={m.temp >= t.tempC}>{m.temp == null ? null : nf(m.temp) + ' °C'}</Val>}</td>
    </tr>
  );
}

function Connect({ s }) {
  const found = t => s.devices.find(d => d.type === t && d.online)?.ip;
  const todo = [
    !s.connected.proxmox && ['Proxmox', found('proxmox'), 'per vedere il server e le sue macchine virtuali'],
    !s.connected.synology && ['Synology', found('nas'), 'per vedere lo spazio sui dischi'],
  ].filter(Boolean);
  if (!todo.length) return null;
  return <div className="connect">{todo.map(([n, ip, why]) => (
    <p key={n}><span><b>{n}</b> {ip ? <>trovato a <span className="measured">{ip}</span>, da collegare {why}.</> : <>non ancora collegato: serve {why}.</>}</span>
      <a className="btn" href={href('/impostazioni')}>Collega {n}</a></p>))}</div>;
}

export default function Overview({ s }) {
  const [at, setAt] = useState(null);
  const list = ordered(s.machines), { start, step, points } = s.trace;
  const disks = s.machines.filter(m => m.online).flatMap(m => m.disks.filter(d => d.total).map(d => ({ ...d, m }))).sort((a, b) => pctOf(b) - pctOf(a));
  const online = s.devices.filter(d => d.online), pinned = s.devices.filter(d => d.pinned);
  const counts = Object.keys(TYPES).map(t => [t, online.filter(d => d.type === t).length]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <Headline alerts={s.alerts} machines={s.machines} />
      <section className="panel" aria-labelledby="h-rec">
        <div className="panel-head"><h2 id="h-rec">Ultima ora</h2><span className="measured cool">{at == null ? `${clock(start)} – ${clock(start + step * (points - 1))}` : clock(start + step * at)}</span></div>
        {list.length > 0 && <table className="record">
          <thead><tr><th>Macchina</th><th>Andamento CPU</th><th>CPU</th><th>RAM</th><th>Spazio libero</th><th>Temperatura</th></tr></thead>
          <tbody>{list.map(m => <Row key={m.id} m={m} s={s} at={at} setAt={setAt} />)}</tbody>
        </table>}
        <Connect s={s} />
      </section>
      <div className="split">
        <section className="panel" aria-labelledby="h-disk">
          <div className="panel-head"><h2 id="h-disk">Spazio sui dischi</h2></div>
          {disks.length ? <ul className="disks">{disks.slice(0, 8).map((d, i) => (
            <li key={i}><span><b>{d.name}</b> <small>{d.m.name}</small></span><span><Val bad={pctOf(d) >= s.thresholds.diskPercent}>{bytes(d.total - d.used)}</Val> <small>liberi di {bytes(d.total)}</small></span><DiskBar disk={d} limit={s.thresholds.diskPercent} /></li>))}</ul>
            : <p className="pad dim">I dischi compaiono quando colleghi una macchina.</p>}
        </section>
        <section className="panel" aria-labelledby="h-home">
          <div className="panel-head"><h2 id="h-home">In casa</h2><a href={href('/dispositivi')}>{online.length} connessi</a></div>
          {pinned.length ? <ul className="people">{pinned.map(d => <li key={d.mac} className={d.online ? 'here' : ''}><b>{d.name || d.ip}</b><small>{d.online ? 'connesso' : `visto ${ago(d.lastSeen, s.now)}`}</small></li>)}</ul>
            : online.length > 0 && <p className="pad dim">Metti in evidenza i telefoni di famiglia e vedrai qui chi è in casa. <a href={href('/dispositivi', { tipo: 'phone' })}>Scegli i telefoni</a></p>}
          {counts.length ? <ul className="counts">{counts.map(([t, n]) => <li key={t}><a href={href('/dispositivi', { tipo: t })}>{TYPES[t]}</a><span className="measured">{n}</span></li>)}</ul>
            : <p className="pad dim">Prima scansione della rete in corso, servono circa 15 secondi.</p>}
        </section>
      </div>
    </>
  );
}
