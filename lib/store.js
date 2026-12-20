'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.HM_DATA || path.join(ROOT, 'data');
const CONFIG = process.env.HM_CONFIG || path.join(ROOT, 'config.json');
const DEFAULTS = {
  port: 8088, bind: '0.0.0.0', dashboardPassword: '', agentToken: '', proxmox: [], synology: [],
  network: { subnet: 'auto', scanSeconds: 60, offlineAfterMinutes: 5 },
  thresholds: { diskPercent: 90, ramPercent: 95, tempC: 85, diskTempC: 55 },
};

function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch (e) {
    throw new Error(`${file} non è un JSON valido: ${e.message}`);
  }
}

// Scrittura atomica: un'interruzione a metà non lascia un file troncato.
function writeJson(file, value, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2), { mode });
  fs.renameSync(file + '.tmp', file);
}

const loadData = (name, fallback) => readJson(path.join(DATA, name), fallback);
const saveData = (name, value) => writeJson(path.join(DATA, name), value);

function loadConfig() {
  const saved = readJson(CONFIG, null);
  const c = { ...DEFAULTS, ...saved };
  if (!/^[\w-]{16,}$/.test(c.agentToken) || c.agentToken.startsWith('generato')) {
    c.agentToken = crypto.randomBytes(24).toString('hex');
    writeJson(CONFIG, c, 0o600);
    if (!saved) console.log(`Creato ${CONFIG}: inserisci lì i dati di Proxmox e Synology.`);
  }
  c.network = { ...DEFAULTS.network, ...c.network };
  c.thresholds = { ...DEFAULTS.thresholds, ...c.thresholds };
  return c;
}

const saveConfig = c => writeJson(CONFIG, c, 0o600);

module.exports = { ROOT, DATA, loadConfig, saveConfig, loadData, saveData };
