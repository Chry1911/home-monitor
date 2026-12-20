'use strict';
const { spawn } = require('child_process');
const { clean } = require('../lib/agents');

// Tiene in vita lo script che legge i sensori e consegna un campione ogni pochi secondi.
function startAgent(script, seconds, onSample) {
  let child, stopped = false, timer;
  const run = () => {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Stream', '-Seconds', String(seconds)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    child.stdout.setEncoding('utf8').on('data', d => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) {
        let raw;
        try { raw = JSON.parse(l); } catch { continue; }
        const sample = clean(raw);
        if (sample) onSample(sample, raw);
      }
    });
    child.on('error', () => {});
    child.on('close', () => { if (!stopped) timer = setTimeout(run, 5000); });
  };
  run();
  return () => { stopped = true; clearTimeout(timer); child.kill(); };
}
module.exports = { startAgent };
