// Uso: npx electron tools/make-icon.js (genera desktop/icon.png da ui/public/icon.svg)
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const svg = fs.readFileSync(path.join(root, 'ui/public/icon.svg')).toString('base64');
  const png = await w.webContents.executeJavaScript(`new Promise((ok, ko) => {
    const i = new Image(); i.onerror = ko; i.width = i.height = 256;
    i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(i, 0, 0, 256, 256); ok(c.toDataURL('image/png').split(',')[1]); };
    i.src = 'data:image/svg+xml;base64,${svg}';
  })`);
  fs.writeFileSync(path.join(root, 'desktop/icon.png'), Buffer.from(png, 'base64'));
}).catch(e => console.error(e)).finally(() => app.exit());
