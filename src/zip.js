import zlib from 'node:zlib';

// Minimal ZIP reader/writer for project archives and method packs.
// Deflate or stored entries only, no encryption, no zip64. Timestamps are fixed
// so the same inputs always produce the same bytes.

export const ZIP_LIMITS = {
  maxEntries: 5000,
  maxBytes: 256 * 1024 * 1024,
  maxEntryBytes: 64 * 1024 * 1024
};

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = 33; // 1980-01-01

function safeName(name) {
  const n = String(name);
  if (!n || n.startsWith('/') || n.includes('\\') || n.split('/').some(seg => seg === '..' || seg === '')) {
    throw Object.assign(new Error(`unsafe archive path: ${n}`), { code: 'ARCHIVE_PATH_UNSAFE' });
  }
  return n;
}

/** entries: [{ name, data: Buffer }] -> Buffer */
export function writeZip(entries) {
  if (entries.length > ZIP_LIMITS.maxEntries) throw Object.assign(new Error('too many entries'), { code: 'ARCHIVE_TOO_LARGE' });
  const locals = [];
  const centrals = [];
  let offset = 0;
  let total = 0;
  for (const e of entries) {
    const name = Buffer.from(safeName(e.name), 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    total += data.length;
    if (total > ZIP_LIMITS.maxBytes) throw Object.assign(new Error('archive exceeds 256 MB'), { code: 'ARCHIVE_TOO_LARGE' });
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

/** Buffer -> [{ name, data: Buffer }]. Verifies CRC and sizes for every entry. */
export function readZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw Object.assign(new Error('not a zip archive'), { code: 'ARCHIVE_INVALID' });
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw Object.assign(new Error('zip end record not found'), { code: 'ARCHIVE_INVALID' });
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count > ZIP_LIMITS.maxEntries) throw Object.assign(new Error('too many entries'), { code: 'ARCHIVE_TOO_LARGE' });
  const out = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw Object.assign(new Error('central directory corrupt'), { code: 'ARCHIVE_INVALID' });
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = safeName(buf.toString('utf8', p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (size > ZIP_LIMITS.maxEntryBytes) throw Object.assign(new Error(`${name} exceeds entry limit`), { code: 'ARCHIVE_TOO_LARGE' });
    total += size;
    if (total > ZIP_LIMITS.maxBytes) throw Object.assign(new Error('archive expands past 256 MB'), { code: 'ARCHIVE_TOO_LARGE' });

    if (buf.readUInt32LE(localOff) !== 0x04034b50) throw Object.assign(new Error(`${name}: local header corrupt`), { code: 'ARCHIVE_INVALID' });
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: ZIP_LIMITS.maxEntryBytes }); }
      catch (e) { throw Object.assign(new Error(`${name}: corrupt deflate stream (${e.code || e.message})`), { code: 'ARCHIVE_CORRUPT' }); }
    }
    else throw Object.assign(new Error(`${name}: unsupported compression method ${method}`), { code: 'ARCHIVE_INVALID' });
    if (data.length !== size) throw Object.assign(new Error(`${name}: size mismatch`), { code: 'ARCHIVE_CORRUPT' });
    if (crc32(data) !== crc) throw Object.assign(new Error(`${name}: CRC mismatch`), { code: 'ARCHIVE_CORRUPT' });
    out.push({ name, data });
  }
  return out;
}
