import '@fontsource/host-grotesk/400.css';
import '@fontsource/host-grotesk/500.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import './app.css';
import { createRoot } from 'react-dom/client';
import { useEffect } from 'react';
import { ago, usePoll, useRoute } from './lib.js';
import Overview from './Overview.jsx';
import Machine from './Machine.jsx';
import Devices from './Devices.jsx';
import Settings from './Settings.jsx';

const PAGES = [['/', 'Panoramica'], ['/dispositivi', 'Dispositivi'], ['/impostazioni', 'Impostazioni']];

function App() {
  const { path, query } = useRoute();
  const { data: s, error, refresh } = usePoll('/api/state', 5000);
  useEffect(() => { scrollTo(0, 0); }, [path]);
  const id = path.startsWith('/macchina/') && decodeURIComponent(path.slice(10));
  return (
    <>
      <header className="shell">
        <div className="container shell-in">
          <a href="#/" className="brand" aria-label="Home Monitor, panoramica">Home Monitor</a>
          <nav aria-label="Pagine">
            {PAGES.map(([p, t]) => <a key={p} href={'#' + p} aria-current={path === p || (id && p === '/') ? 'page' : undefined}>{t}</a>)}
          </nav>
          <p className="shell-note" role="status">
            {error && s ? <span className="is-bad">Collegamento perso, dati di {ago(s.now, Date.now())}</span>
              : s && (s.network.scanning ? 'Controllo la rete…' : s.network.lastScan && `Rete controllata ${ago(s.network.lastScan, s.now)}`)}
          </p>
        </div>
      </header>
      <main className="container">
        {!s ? (error
          ? <section className="panel pad empty"><h1>Il server non risponde</h1><p>{error}. Controlla che Home Monitor sia acceso sul PC principale: riprovo da solo ogni 5 secondi.</p></section>
          : <div className="skeleton" aria-busy="true" aria-label="Caricamento"><i /><i /><i /></div>)
          : id ? <Machine id={id} s={s} refresh={refresh} query={query} />
            : path === '/dispositivi' ? <Devices s={s} refresh={refresh} query={query} />
              : path === '/impostazioni' ? <Settings s={s} refresh={refresh} />
                : <Overview s={s} />}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')).render(<App />);
