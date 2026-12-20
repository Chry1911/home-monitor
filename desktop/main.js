'use strict';
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, nativeTheme, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.env.HM_USERDATA) app.setPath('userData', process.env.HM_USERDATA);
if (app.requestSingleInstanceLock()) main(); else app.quit();

function main() {
  const dir = app.getPath('userData'), file = path.join(dir, 'app.json');
  // Vanno impostati prima di caricare i moduli del server.
  process.env.HM_DATA = path.join(dir, 'server', 'data');
  process.env.HM_CONFIG = path.join(dir, 'server', 'config.json');
  const { createHub } = require('../lib/hub');
  const { localInterface, portOpen, subnetHosts } = require('../lib/network');
  const { startAgent } = require('./agent');

  const dist = path.join(__dirname, '..', 'dist');
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
  const script = app.isPackaged ? path.join(process.resourcesPath, 'agent-windows.ps1') : path.join(__dirname, '..', 'agents', 'agent-windows.ps1');
  let cfg = { mode: null, hub: null, token: null, onTop: false, theme: 'light', visible: true, autostart: true, x: null, y: null };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* primo avvio */ }
  const save = patch => {
    Object.assign(cfg, patch);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(cfg, null, 2));
    fs.renameSync(file + '.tmp', file);
  };

  const WIDTH = 400;
  let blurredAt = 0, pollNow = null;
  let widget, dash, setup, tray, hub, stopAgent, pollTimer, run = 0, quitting = false;
  const live = { local: null, state: null, error: null, updated: null };
  const secure = { contextIsolation: true, sandbox: true };
  const web = { ...secure, preload: path.join(__dirname, 'preload.js') };

  const push = () => { if (widget && !widget.isDestroyed()) widget.webContents.send('data', {
    ...live, onTop: cfg.onTop, maxHeight: maxHeight(), theme: cfg.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : cfg.theme,
  }); };
  const maxHeight = () => screen.getDisplayMatching(widget.getBounds()).workArea.height - 24;
  const talk = (url, body) => fetch(cfg.hub + url, {
    method: body ? 'POST' : 'GET', headers: { 'X-Agent-Token': cfg.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(6000),
  });

  function lock(win, allowed) {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => { if (!allowed || new URL(url).origin !== allowed()) e.preventDefault(); });
  }

  function placeWidget() {
    const fits = cfg.x != null && screen.getAllDisplays().some(({ workArea: a }) => cfg.x >= a.x - 40 && cfg.x < a.x + a.width - 80 && cfg.y >= a.y - 10 && cfg.y < a.y + a.height - 60);
    if (fits) return widget.setPosition(cfg.x, cfg.y);
    const a = screen.getPrimaryDisplay().workArea;
    widget.setPosition(a.x + a.width - WIDTH - 12, a.y + 12);
  }
  function openWidget() {
    if (widget) return;
    widget = new BrowserWindow({ width: WIDTH, height: 420, show: false, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: cfg.onTop, title: 'Home Monitor', icon, webPreferences: { ...web, backgroundThrottling: false } });
    lock(widget);
    placeWidget();
    widget.loadFile(path.join(dist, 'widget.html'));
    widget.webContents.on('did-finish-load', push);
    widget.once('ready-to-show', () => { if (cfg.visible) widget.showInactive(); });
    widget.on('blur', () => { blurredAt = Date.now(); });
    widget.on('moved', () => { const [x, y] = widget.getPosition(); save({ x, y }); });
    widget.on('close', e => { if (!quitting) { e.preventDefault(); setVisible(false); } });
    widget.on('closed', () => { widget = null; });
  }
  function setVisible(v) {
    save({ visible: v });
    if (widget) { if (v) widget.showInactive(); else widget.hide(); }
    menu();
  }

  // Clic sull'icona: se il widget è già davanti lo chiude, altrimenti lo porta davanti.
  function toggleWidget() {
    if (!widget) return openSetup();
    if (widget.isVisible() && (cfg.onTop || Date.now() - blurredAt < 400)) return setVisible(false);
    setVisible(true);
    widget.moveTop(); widget.focus();
  }
  function setPin(v) { save({ onTop: v }); widget?.setAlwaysOnTop(v); push(); menu(); }

  function openDash(hash = '') {
    if (!cfg.mode) return openSetup();
    const url = cfg.hub + '/' + (/^#\/[\w/%:.?=-]*$/.test(hash) ? hash : '');
    if (dash) {
      if (hash) dash.loadURL(url).catch(() => {});
      if (dash.isMinimized()) dash.restore();
      return dash.focus();
    }
    dash = new BrowserWindow({ width: 1280, height: 860, minWidth: 420, minHeight: 480, backgroundColor: '#0f1317', title: 'Home Monitor', icon, webPreferences: secure });
    dash.removeMenu();
    lock(dash, () => cfg.hub);
    // Il token identifica questo PC, così la dashboard si apre anche se c'è una password.
    dash.webContents.session.webRequest.onBeforeSendHeaders((d, cb) => {
      if (new URL(d.url).origin === cfg.hub) d.requestHeaders['X-Agent-Token'] = cfg.token;
      cb({ requestHeaders: d.requestHeaders });
    });
    const load = () => { if (dash) dash.loadURL(url).catch(() => {}); };
    dash.webContents.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) setTimeout(load, 3000); });
    load();
    dash.on('closed', () => { dash = null; });
  }

  function openSetup() {
    if (setup) return setup.focus();
    setup = new BrowserWindow({ width: 560, height: 640, resizable: false, maximizable: false, backgroundColor: '#0f1317', title: 'Configura Home Monitor', icon, webPreferences: web });
    setup.removeMenu();
    lock(setup);
    setup.loadFile(path.join(dist, 'setup.html'));
    setup.on('closed', () => { setup = null; if (!cfg.mode) app.quit(); });
  }

  // Solo dal programma installato: in sviluppo registrerebbe electron.exe.
  const autostart = () => { if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: cfg.autostart }); };
  function menu() {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Apri la dashboard', enabled: !!cfg.mode, click: () => openDash() },
      { type: 'separator' },
      { label: 'Mostra il widget', type: 'checkbox', checked: cfg.visible, click: i => setVisible(i.checked) },
      { label: 'Sempre in primo piano', type: 'checkbox', checked: cfg.onTop, click: i => setPin(i.checked) },
      { label: 'Tema del widget', submenu: [['light', 'Chiaro'], ['dark', 'Scuro'], ['system', 'Come Windows']].map(([k, label]) => ({ label, type: 'radio', checked: cfg.theme === k, click: () => { save({ theme: k }); push(); } })) },
      { label: 'Avvia con Windows', type: 'checkbox', checked: cfg.autostart, click: i => { save({ autostart: i.checked }); autostart(); } },
      { type: 'separator' },
      { label: 'Cambia configurazione', click: openSetup },
      { label: 'Esci', click: () => app.quit() },
    ]));
  }

  function stop() {
    run++;
    clearTimeout(pollTimer);
    stopAgent?.(); stopAgent = null;
    hub?.stop(); hub = null;
    pollNow = null;
    Object.assign(live, { local: null, state: null, error: null, updated: null });
  }
  async function start() {
    stop();
    const mine = run;
    if (cfg.mode === 'hub') {
      const h = createHub();
      const port = await h.start();
      hub = h;
      save({ hub: `http://127.0.0.1:${port}`, token: h.token });
    }
    stopAgent = startAgent(script, 5, (sample, raw) => {
      live.local = sample;
      live.updated = Date.now();
      push();
      talk('/api/agent', raw).catch(() => { /* lo segnala già la lettura dello stato */ });
    });
    const poll = async () => {
      clearTimeout(pollTimer);
      let state = live.state, error = null;
      try {
        const r = await talk('/api/state');
        if (!r.ok) throw new Error(`Il PC principale risponde con errore ${r.status}`);
        state = await r.json();
      } catch (e) { error = e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'PC principale non raggiungibile' : e.message; }
      if (mine !== run) return;
      Object.assign(live, { state, error });
      if (!error) live.updated = Date.now();
      push();
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, 5000);
    };
    pollNow = poll;
    pollTimer = setTimeout(poll, 800);
  }
  async function configure(patch) {
    const before = { ...cfg };
    save(patch);
    try { await start(); } catch (e) {
      save(before);
      if (before.mode) await start().catch(() => {});
      throw e;
    }
    dash?.close();
    autostart(); openWidget(); setVisible(true);
    setTimeout(openDash, 300);
    setup?.close();
  }

  const origin = text => {
    const m = /^(?:http:\/\/)?([\w.-]+)(?::(\d{1,5}))?\/?$/.exec(String(text).trim());
    if (!m) throw new Error('Indirizzo non valido');
    return `http://${m[1].toLowerCase()}:${m[2] || 8088}`;
  };
  const hello = async base => {
    const j = await (await fetch(base + '/api/hello', { signal: AbortSignal.timeout(3000) })).json();
    if (j.app !== 'home-monitor') throw new Error('non è Home Monitor');
    return { url: base, name: String(j.name).slice(0, 60) };
  };
  const CALLS = {
    resize: h => {
      if (!widget || !(h > 40 && h < 20000)) return;
      const b = widget.getBounds(), area = screen.getDisplayMatching(b).workArea, height = Math.round(Math.min(h, maxHeight()));
      // Se crescendo uscirebbe in basso, sale quanto basta.
      widget.setBounds({ x: b.x, y: Math.max(area.y, Math.min(b.y, area.y + area.height - height - 8)), width: WIDTH, height });
    },
    dash: hash => openDash(typeof hash === 'string' ? hash : ''),
    pin: () => setPin(!cfg.onTop),
    refresh: () => pollNow?.(),
    find: async () => {
      const me = await localInterface();
      const open = await Promise.all(subnetHosts(me.cidr).filter(ip => ip !== me.ip).map(async ip => await portOpen(ip, 8088) && ip));
      return (await Promise.all(open.filter(Boolean).map(ip => hello(origin(ip)).catch(() => null)))).filter(Boolean);
    },
    hub: ({ autostart: a }) => configure({ mode: 'hub', autostart: !!a }),
    pair: async ({ address, code, autostart: a }) => {
      const base = origin(address);
      await hello(base).catch(() => { throw new Error('Non trovo Home Monitor a questo indirizzo. Controlla che il PC principale sia acceso e che il suo firewall lo consenta.'); });
      const r = await fetch(base + '/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(5000) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      await configure({ mode: 'client', hub: base, token: j.token, autostart: !!a });
    },
  };
  ipcMain.handle('hm', async (e, name, arg) => {
    if (!e.senderFrame?.url.startsWith('file:') || !Object.hasOwn(CALLS, name)) throw new Error('non ammesso');
    try { return { ok: await CALLS[name](arg) ?? null }; } catch (x) { return { error: x.message }; }
  });

  app.setAppUserModelId('it.homemonitor.app');
  app.on('second-instance', () => { if (!cfg.mode) return openSetup(); setVisible(true); openDash(); });
  app.on('window-all-closed', () => { /* resta nell'area di notifica */ });
  app.on('before-quit', () => { quitting = true; stop(); });
  app.whenReady().then(async () => {
    tray = new Tray(icon.resize({ width: 32, height: 32 }));
    tray.setToolTip('Home Monitor');
    tray.on('click', toggleWidget);
    nativeTheme.on('updated', push);
    menu();
    screen.on('display-removed', () => widget && placeWidget());
    if (!cfg.mode) return openSetup();
    try { await start(); openWidget(); } catch (e) { dialog.showErrorBox('Home Monitor non può partire', e.message); openSetup(); }
  });
}
