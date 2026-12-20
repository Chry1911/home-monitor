import { useState } from 'react';
import { ago, api, bytes, clock, href, KINDS, nf, pctOf, span, usePoll } from './lib.js';
import { Bar, Button, DiskBar, hover, Trace, Val } from './parts.jsx';

const CHARTS = [['cpu', 'CPU', '%', 100], ['ram', 'RAM', '%', 100], ['temp', 'Temperatura', ' °C', 100]];

function Charts({ id, range, limits }) {
  const { data: h, error } = usePoll(`/api/history?id=${encodeURIComponent(id)}&range=${range}`, range === 'day' ? 60000 : 10000);
  const [at, setAt] = useState(null);
  if (error && !h) return <p className="pad is-bad">Storico non disponibile: {error}</p>;
  if (!h) return <div className="skeleton pad" aria-busy="true"><i /></div>;
  const end = h.start + h.step * (h.points - 1);
  return (
    <div className="charts">
      {CHARTS.map(([k, name, unit, max]) => {
        const known = h[k].filter(v => v != null);
        if (!known.length) return <div className="chart" key={k}><h3>{name}</h3><p className="dim">{k === 'temp' ? 'Nessun sensore di temperatura leggibile.' : 'Nessun dato in questo periodo.'}</p></div>;
        const v = at == null ? known[known.length - 1] : h[k][at];
        return (
          <div className="chart" key={k}>
            <h3>{name}</h3>
            <p className="reading">{v == null ? '–' : nf(v) + unit}</p>
            <p className="dim">massimo <span className="measured">{nf(Math.max(...known)) + unit}</span></p>
            <div className="plot" {...hover(h.points, setAt)}><Trace values={h[k]} max={max} at={at} bad={v >= limits[k]} /></div>
          </div>);
      })}
      <div className="axis measured"><span>{clock(h.start)}</span><span>{at == null ? '' : clock(h.start + h.step * at)}</span><span>{clock(end)}</span></div>
    </div>
  );
}

export default function Machine({ id, s, refresh, query }) {
  const m = s.machines.find(x => x.id === id), t = s.thresholds, range = query.periodo === 'giorno' ? 'day' : 'hour';
  const [err, setErr] = useState('');
  if (!m) return <section className="panel pad empty"><h1>Macchina non trovata</h1><p>Forse è stata rimossa o rinominata. <a href="#/">Torna alla panoramica</a></p></section>;
  const remove = () => api('/api/pc/remove', { host: m.name }).then(() => { location.hash = '/'; refresh(); }, e => setErr(e.message));
  const facts = [['Processore', m.model], ['Sistema', m.os], ['Core', m.cores], ['RAM', m.ram?.total && bytes(m.ram.total)], ['Disco assegnato', m.allocated && bytes(m.allocated)], ['Accesa da', span(m.uptime)]].filter(f => f[1]);
  const path = href('/macchina/' + encodeURIComponent(id)).slice(1);
  return (
    <>
      <section className="headline">
        <p><a href="#/">Panoramica</a></p>
        <h1>{m.name}</h1>
        <p>{KINDS[m.kind]}, {m.online ? 'in funzione' : m.lastSeen ? `spento, visto ${ago(m.lastSeen, s.now)}` : m.error ? 'non risponde' : 'spenta'}</p>
        {m.error && <p className="is-bad">{m.error}{m.updated ? `. Ultimi dati di ${ago(m.updated, s.now)}` : ''}</p>}
        {m.note && <p>{m.note}.</p>}
        {m.kind === 'pve' && !m.agent && <p>Proxmox non fornisce le temperature: per leggerle aggiungi l’agente dalle <a href="#/impostazioni">impostazioni</a>, sezione Altri PC.</p>}
        {m.kind === 'pc' && !m.online && <p><Button onClick={remove}>Rimuovi dall’elenco</Button> {err && <span className="is-bad">{err}</span>}</p>}
      </section>
      <section className="panel">
        <div className="panel-head"><h2>Andamento</h2>
          <div className="tabs" role="group" aria-label="Periodo">
            <a href={'#' + path} aria-current={range === 'hour' ? 'true' : undefined}>Ultima ora</a><a href={href(path, { periodo: 'giorno' })} aria-current={range === 'day' ? 'true' : undefined}>Ultimo giorno</a>
          </div></div>
        <Charts key={range} id={id} range={range} limits={{ cpu: 101, ram: t.ramPercent, temp: t.tempC }} />
      </section>
      <div className="split">
        <section className="panel">
          <div className="panel-head"><h2>Dischi</h2></div>
          {m.disks.length ? <ul className="disks">{m.disks.map((d, i) => <li key={i}><span><b>{d.name}</b></span><span><Val bad={pctOf(d) >= t.diskPercent}>{bytes(d.total - d.used)}</Val> <small>liberi di {bytes(d.total)}</small></span><DiskBar disk={d} limit={t.diskPercent} /></li>)}</ul>
            : <p className="pad dim">{m.note || 'Spazio non disponibile.'}</p>}
          {m.gpus.length > 0 && <><div className="panel-head seam"><h2>Scheda grafica</h2></div><ul className="disks">{m.gpus.map((g, i) => <li key={i}><span><b>{g.name}</b></span><span><Val>{g.load == null ? null : nf(g.load) + '%'}</Val>{g.temp != null && <> <Val bad={g.temp >= t.tempC}>{nf(g.temp)} °C</Val></>}</span><Bar value={g.load} label={`Carico di ${g.name}`} />
            {g.memTotal && <small>Memoria {bytes(g.memUsed)} di {bytes(g.memTotal)}</small>}</li>)}</ul></>}
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Scheda</h2></div>
          <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {m.temps.length > 0 && <><div className="panel-head seam"><h2>{m.kind === 'nas' ? 'Temperatura dei dischi' : 'Sensori'}</h2></div>
            <dl className="facts">{m.temps.map((x, i) => <div key={i}><dt>{x.name}</dt><dd className="measured">{nf(x.c)} °C</dd></div>)}</dl></>}
        </section>
      </div>
    </>
  );
}
