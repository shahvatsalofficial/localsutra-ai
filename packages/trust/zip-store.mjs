// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// STORE-method zip (compression method 0). No network. No filesystem.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const MAX_ENTRIES = 32;
const MAX_ENTRY = 1_000_000;
const MAX_TOTAL = 2_000_000;

export function crc32(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function assertSafeZipName(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > 120) throw new Error('Zip entry name refused');
  if (name.includes('\0') || name.includes('\\') || name.includes(':') || name.startsWith('/')) throw new Error('Path traversal refused');
  const parts = name.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) throw new Error('Path traversal refused');
  if (!parts.every(part => /^[A-Za-z0-9._-]{1,80}$/.test(part))) throw new Error('Zip entry name refused');
}

export function zipStore(entries) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_ENTRIES) throw new Error('Zip entries refused');
  const locals = [];
  const centrals = [];
  const seen = new Set();
  let offset = 0;
  let total = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') throw new Error('Zip entry refused');
    assertSafeZipName(entry.name);
    if (seen.has(entry.name)) throw new Error('Zip entry name refused');
    seen.add(entry.name);
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    if (data.length > MAX_ENTRY) throw new Error('Zip entry too large');
    total += data.length;
    if (total > MAX_TOTAL) throw new Error('Zip entry too large');
    const crc = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    locals.push(local, data);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, eocd]);
}

function readU16(buf, offset) {
  if (offset < 0 || offset + 2 > buf.length) throw new Error('Zip truncated');
  return buf.readUInt16LE(offset);
}

function readU32(buf, offset) {
  if (offset < 0 || offset + 4 > buf.length) throw new Error('Zip truncated');
  return buf.readUInt32LE(offset);
}

export function unzipStore(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input ?? '');
  if (buf.length < 22 || buf.length > MAX_TOTAL + 200_000) throw new Error('Zip truncated');
  let eocd = -1;
  const scan = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= scan; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Zip end record missing');
  if (readU16(buf, eocd + 4) !== 0 || readU16(buf, eocd + 6) !== 0) throw new Error('Zip spans disks');
  const entries = readU16(buf, eocd + 8);
  const total = readU16(buf, eocd + 10);
  if (entries !== total || entries > MAX_ENTRIES) throw new Error('Zip directory refused');
  const cdSize = readU32(buf, eocd + 12);
  const cdOff = readU32(buf, eocd + 16);
  if (readU16(buf, eocd + 20) !== 0) throw new Error('Zip comment refused');
  if (cdOff > buf.length || cdSize > buf.length || cdOff + cdSize > buf.length) throw new Error('Zip directory refused');
  const out = [];
  let p = cdOff;
  const end = cdOff + cdSize;
  let prevEnd = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > end || readU32(buf, p) !== 0x02014b50) throw new Error('Zip directory entry refused');
    if (readU16(buf, p + 8) !== 0) throw new Error('Zip flags refused');
    const method = readU16(buf, p + 10);
    const crc = readU32(buf, p + 16);
    const comp = readU32(buf, p + 20);
    const uncomp = readU32(buf, p + 24);
    const nameLen = readU16(buf, p + 28);
    const extraLen = readU16(buf, p + 30);
    const commentLen = readU16(buf, p + 32);
    const localOff = readU32(buf, p + 42);
    if (p + 46 + nameLen + extraLen + commentLen > end) throw new Error('Zip directory truncated');
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    assertSafeZipName(name);
    if (method !== 0 || comp !== uncomp || uncomp > MAX_ENTRY) throw new Error('Zip compression refused');
    if (localOff < prevEnd || localOff + 30 > buf.length || readU32(buf, localOff) !== 0x04034b50) throw new Error('Zip local header refused');
    if (readU16(buf, localOff + 6) !== 0 || readU16(buf, localOff + 8) !== 0) throw new Error('Zip compression refused');
    const lcrc = readU32(buf, localOff + 14);
    const lcomp = readU32(buf, localOff + 18);
    const luncomp = readU32(buf, localOff + 22);
    const lnameLen = readU16(buf, localOff + 26);
    const lextra = readU16(buf, localOff + 28);
    if (lcrc !== crc || lcomp !== comp || luncomp !== uncomp) throw new Error('Zip local header mismatch');
    const dataOff = localOff + 30 + lnameLen + lextra;
    if (dataOff + uncomp > cdOff || dataOff > buf.length) throw new Error('Zip entry overlaps directory');
    const data = buf.subarray(dataOff, dataOff + uncomp);
    if (crc32(data) !== crc) throw new Error('Zip checksum mismatch');
    const localName = buf.toString('utf8', localOff + 30, localOff + 30 + lnameLen);
    if (localName !== name) throw new Error('Zip name mismatch');
    out.push({name, data: Buffer.from(data)});
    prevEnd = dataOff + uncomp;
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== end) throw new Error('Zip directory length mismatch');
  return out;
}
