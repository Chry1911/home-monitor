import { useEffect, useState } from 'react';
import { api } from './lib.js';
import { Button } from './parts.jsx';

const PVE_CMD = `pveum user add monitor@pve
pveum role add HomeMonitor --privs "VM.GuestAgent.Audit"
pveum acl modify / --users monitor@pve --roles PVEAuditor,HomeMonitor
pveum user token add monitor@pve dashboard --privsep 0`;

function Copy({ text }) {
  const [done, set] = useState('');
  const copy = async () => {
    try {
      // Gli appunti moderni richiedono HTTPS o localhost: in rete locale si ripiega sulla selezione.
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else {
        const t = Object.assign(document.createElement('textarea'), { value: text });
        document.body.append(t); t.select();
        const ok = document.execCommand('copy'); t.remove();
        if (!ok) throw new Error();
      }
      set('Copiato');
    } catch { set('Copia a mano'); }
    setTimeout(set, 2000, '');
  };
  return <div className="code"><pre>{text}</pre><Button onClick={copy}>{done || 'Copia'}</Button></div>;
}

const Field = ({ label, hint, ...p }) => <label className="field"><span>{label}</span><input autoComplete="off" spellCheck={false} {...p} /><small>{hint}</small></label>;

function Form({ onSubmit, children, submit, primary }) {
  const [st, set] = useState({});
  const go = async e => {
    e.preventDefault();
    const f = e.currentTarget, data = Object.fromEntries(new FormData(f));
    set({ busy: true });
    try { set({ ok: await onSubmit(data) || 'Salvato' }); f.querySelectorAll('[type=password]').forEach(i => { i.value = ''; }); } catch (x) { set({ error: x.message }); }
  };
  return <form onSubmit={go}>{children}<div className="form-end"><button type="submit" className={`btn ${primary ? 'btn--primary' : ''}`} disabled={st.busy}>{st.busy ? 'Provo il collegamento…' : submit}</button>
    <p role="status" className={st.error ? 'is-bad' : 'is-ok'}>{st.error || st.ok}</p></div></form>;
}

function Pairing({ c }) {
  const [p, set] = useState(null), [err, setErr] = useState(''), [left, setLeft] = useState(0);
  useEffect(() => {
    if (!p) return;
    const tick = () => { const l = Math.ceil((p.until - Date.now()) / 1000); l > 0 ? setLeft(l) : set(null); };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [p]);
  return <>
    <p>Installa Home Monitor sull’altro PC, scegli "Collega a un PC già attivo" e scrivi questo codice. Vale per un PC solo.</p>
    {p && <p className="pair"><span className="reading">{p.code.slice(0, 3)} {p.code.slice(3)}</span><span className="dim">scade tra {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span></p>}
    <div className="form-end"><Button onClick={() => api('/api/pair/start', {}).then(r => { setErr(''); set(r); }, e => setErr(e.message))}>{p ? 'Crea un altro codice' : 'Crea un codice'}</Button>{err && <p className="is-bad">{err}</p>}</div>
    {c.addresses.length > 0 && <details><summary>Server Linux, oppure temperature del nodo Proxmox</summary><p>Incolla questo comando nella shell del server, come root. Aggiungi --docker in fondo per vedere anche i container Docker: in quel caso l’agente ottiene pieno accesso a Docker su quella macchina.</p>
      <Copy text={`curl -fsS http://${c.addresses[0]}:${c.port}/agent/install-linux.sh | bash -s -- http://${c.addresses[0]}:${c.port} ${c.agentToken}`} /></details>}
    {c.addresses.length > 0 && <p className="dim">Se non lo trova da solo, l’indirizzo di questo PC è {c.addresses.map((a, i) => <span key={a}>{i ? ' oppure ' : ''}<span className="measured">{a}:{c.port}</span></span>)}.</p>}
  </>;
}

export default function Settings({ s, refresh }) {
  const [c, set] = useState(null), [err, setErr] = useState('');
  const load = () => api('/api/settings').then(set, e => setErr(e.message));
  useEffect(() => { if (s.admin) load(); }, [s.admin]);
  if (!s.admin) return <section className="panel pad empty"><h1>Impostazioni non disponibili da qui</h1><p>Per sicurezza si cambiano solo dal PC principale, quello su cui gira il server. Se vuoi farlo anche da altri dispositivi, imposta lì una password e poi accedi da qui.</p></section>;
  if (!c) return err ? <section className="panel pad"><p className="is-bad">{err}</p></section> : <div className="skeleton" aria-busy="true"><i /><i /></div>;
  const found = t => s.devices.find(d => d.type === t && d.online)?.ip || '';
  const save = (url, done) => async b => { await api(url, b); await load(); refresh(); return done; };
  const off = kind => api('/api/settings/disconnect', { kind }).then(() => { load(); refresh(); }, e => setErr(e.message));
  const T = [['diskPercent', 'Disco pieno oltre', '%'], ['ramPercent', 'RAM oltre', '%'], ['tempC', 'CPU e GPU oltre', '°C'], ['diskTempC', 'Dischi del NAS oltre', '°C']];
  return (
    <>
      <section className="headline"><h1>Impostazioni</h1></section>
      {err && <p className="is-bad">{err}</p>}
      <div className="panel settings">
        <section><div><h2>Proxmox</h2><p>{c.proxmox ? `Collegato a ${c.proxmox.host}` : 'Server e macchine virtuali, in sola lettura.'}</p>{c.proxmox && <Button onClick={() => off('proxmox')}>Scollega</Button>}</div>
          <div>
            <details open={!c.proxmox}><summary>Come creare il token</summary>
              <p>Apri la shell del nodo Proxmox e incolla questi comandi. L’ultimo mostra il valore del token una volta sola.</p><Copy text={PVE_CMD} />
              <p className="dim">Con Proxmox 8 scrivi VM.Monitor al posto di VM.GuestAgent.Audit. Per lo spazio usato dentro le VM serve qemu-guest-agent installato in ognuna.</p></details>
            <Form key={c.proxmox?.host} primary={!c.proxmox} submit={c.proxmox ? 'Aggiorna' : 'Collega Proxmox'} onSubmit={save('/api/settings/proxmox', 'Collegato')}>
              <div className="fields"><Field label="Indirizzo" name="host" required defaultValue={c.proxmox?.host || found('proxmox')} /><Field label="Porta" name="port" inputMode="numeric" defaultValue={c.proxmox?.port || 8006} />
                <Field label="Token ID" name="tokenId" required defaultValue={c.proxmox?.tokenId || 'monitor@pve!dashboard'} /><Field label="Valore del token" name="tokenSecret" type="password" autoComplete="new-password" required={!c.proxmox} placeholder={c.proxmox ? 'già salvato' : ''} /></div>
            </Form></div></section>
        <section><div><h2>Synology</h2><p>{c.synology ? `Collegato a ${c.synology.host}` : 'Spazio, dischi e temperature del NAS.'}</p>{c.synology && <Button onClick={() => off('synology')}>Scollega</Button>}</div>
          <div><p>Crea in DSM un utente dedicato, senza verifica in due passaggi. Con un utente normale vedi lo spazio; con un amministratore anche temperature, CPU e RAM.</p>
            <Form key={c.synology?.host} primary={!!c.proxmox && !c.synology} submit={c.synology ? 'Aggiorna' : 'Collega Synology'} onSubmit={b => save('/api/settings/synology', 'Collegato')({ ...b, https: b.https === 'on' })}>
              <div className="fields"><Field label="Indirizzo" name="host" required defaultValue={c.synology?.host || found('nas')} /><Field label="Porta" name="port" inputMode="numeric" defaultValue={c.synology?.port || 5001} />
                <Field label="Utente" name="user" required defaultValue={c.synology?.user} /><Field label="Password" name="password" type="password" autoComplete="new-password" required={!c.synology} placeholder={c.synology ? 'già salvata' : ''} /></div>
              <label className="check"><input type="checkbox" name="https" defaultChecked={c.synology?.https !== false} /> Collegamento cifrato (HTTPS)</label>
            </Form></div></section>
        <section><div><h2>Altri PC</h2><p>Ogni PC con il widget manda qui i suoi dati.</p></div><div><Pairing c={c} /></div></section>
        <section><div><h2>Avvisi</h2><p>Quando segnalare un problema.</p></div>
          <Form submit="Salva soglie" onSubmit={save('/api/settings/thresholds', 'Soglie salvate')}><div className="fields">{T.map(([k, l, u]) => <Field key={k} label={`${l} (${u})`} name={k} type="number" min="1" max="150" required defaultValue={c.thresholds[k]} />)}</div></Form></section>
        <section><div><h2>Password</h2><p>{c.hasPassword ? 'Attiva per chi apre la dashboard da altri dispositivi.' : 'Ora chiunque sia nella tua rete può aprire la dashboard.'}</p></div>
          <Form submit={c.hasPassword ? 'Cambia password' : 'Imposta password'} onSubmit={save('/api/settings/password', 'Password aggiornata')}><div className="fields"><Field label="Nuova password" name="password" type="password" autoComplete="new-password" hint="Lascia vuoto per toglierla. Come nome utente va bene qualsiasi cosa." /></div></Form></section>
      </div>
    </>
  );
}
