import '@fontsource/host-grotesk/400.css';
import '@fontsource/host-grotesk/500.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import './setup.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

async function call(name, arg) {
  const r = await window.hm.call(name, arg);
  if (r.error) throw new Error(r.error);
  return r.ok;
}

function Setup() {
  const [mode, setMode] = useState('hub'), [found, setFound] = useState(null), [address, setAddress] = useState(''), [code, setCode] = useState('');
  const [auto, setAuto] = useState(true), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => {
    // Se in rete c’è già un PC principale, proponi di collegarsi a quello.
    call('find').then(l => { setFound(l); if (l.length) { setAddress(a => a || l[0].url.replace('http://', '')); setMode('client'); } }, () => setFound([]));
  }, []);
  const go = async e => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await (mode === 'hub' ? call('hub', { autostart: auto }) : call('pair', { address, code, autostart: auto })); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <main>
      <h1>Configura Home Monitor</h1>
      <form onSubmit={go}>
        <fieldset disabled={busy}><legend className="visually-hidden">Ruolo di questo PC</legend>
          <label className="opt"><input type="radio" name="ruolo" checked={mode === 'hub'} onChange={() => setMode('hub')} /><b>Questo è il PC principale</b><small>Controlla la rete e raccoglie i dati di tutti. Scegli quello più spesso acceso.</small></label>
          <label className="opt"><input type="radio" name="ruolo" checked={mode === 'client'} onChange={() => setMode('client')} /><b>Collega a un PC già attivo</b><small>{found === null ? 'Cerco il PC principale in rete…' : found.length ? `Trovato: ${found.map(f => f.name).join(', ')}` : 'In rete non ne ho trovati: puoi scrivere l’indirizzo.'}</small></label>
        </fieldset>
        {mode === 'client' ? <><div className="two">
          <label className="field"><span>Indirizzo</span><input name="indirizzo" autoComplete="off" required placeholder="192.168.1.5" value={address} onChange={e => setAddress(e.target.value)} /></label>
          <label className="field"><span>Codice</span><input name="codice" className="measured" inputMode="numeric" autoComplete="off" required maxLength={7} placeholder="000 000" value={code} onChange={e => setCode(e.target.value)} /></label></div>
          <p>Il codice si crea nella dashboard del PC principale: Impostazioni, sezione Altri PC.</p></>
          : <p>Se Windows chiede del firewall, consenti le reti private: serve agli altri PC e al telefono per vedere la dashboard.</p>}
        <label className="check"><input type="checkbox" name="avvio" checked={auto} onChange={e => setAuto(e.target.checked)} /> Avvia insieme a Windows</label>
        <p className="is-bad" role="alert">{err}</p>
        <div className="form-end"><button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Un momento…' : mode === 'hub' ? 'Inizia' : 'Collega questo PC'}</button></div>
      </form>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<Setup />);
