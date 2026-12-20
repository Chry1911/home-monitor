'use strict';
// Quel poco di DNS e NetBIOS che serve per chiedere i nomi ai dispositivi.
const PTR = 12;

function encodeQuery(names) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(names.length, 4);
  const parts = [head];
  for (const n of names) {
    for (const l of n.split('.')) parts.push(Buffer.from([Buffer.byteLength(l)]), Buffer.from(l));
    parts.push(Buffer.from([0, 0, PTR, 0x80, 1])); // 0x80: chiede una risposta diretta
  }
  return Buffer.concat(parts);
}

function readName(buf, off) {
  const labels = [];
  let end = null;
  for (let hops = 0; hops < 64; hops++) {
    const len = buf[off];
    if (len === undefined) throw new Error('pacchetto troncato');
    if (len === 0) return { name: labels.join('.'), end: end ?? off + 1 };
    if ((len & 0xc0) === 0xc0) { end ??= off + 2; off = buf.readUInt16BE(off) & 0x3fff; continue; }
    labels.push(buf.toString('utf8', off + 1, off + 1 + len));
    off += len + 1;
  }
  throw new Error('nome non valido');
}

function decodePtr(buf) {
  const out = [];
  let off = 12;
  for (let i = buf.readUInt16BE(4); i > 0; i--) off = readName(buf, off).end + 4;
  for (let i = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10); i > 0; i--) {
    const n = readName(buf, off);
    const type = buf.readUInt16BE(n.end), len = buf.readUInt16BE(n.end + 8);
    if (type === PTR) out.push({ name: n.name, target: readName(buf, n.end + 10).name });
    off = n.end + 10 + len;
  }
  return out;
}

const NBSTAT = Buffer.concat([
  Buffer.from([0x48, 0x4d, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0x20]),
  Buffer.from('CK' + 'A'.repeat(30)), Buffer.from([0, 0, 0x21, 0, 1]),
]);

function decodeNbstat(buf) {
  for (let i = 0, off = 57; i < (buf[56] || 0) && off + 18 <= buf.length; i++, off += 18) {
    if (buf[off + 15] === 0 && !(buf[off + 16] & 0x80)) return buf.toString('latin1', off, off + 15).trim();
  }
  return null;
}

module.exports = { encodeQuery, decodePtr, NBSTAT, decodeNbstat };
