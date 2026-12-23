export interface ZipEntryInput {
  name: string;
  data: Uint8Array | string;
  mtime?: number | Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(input?: number | Date): { dosTime: number; dosDate: number } {
  const d =
    input instanceof Date
      ? input
      : typeof input === 'number' && Number.isFinite(input)
        ? new Date(input)
        : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

async function tryDeflateRaw(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || raw.length < 32) {
    return null;
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const writePromise = writer.write(copy).then(() => writer.close());

    const chunks: Uint8Array[] = [];
    const reader = cs.readable.getReader();
    let totalLen = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        chunks.push(value);
        totalLen += value.length;
      }
    }
    await writePromise;

    if (totalLen >= raw.length) {
      return null;
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  } catch {
    return null;
  }
}

interface PreparedEntry {
  nameBytes: Uint8Array;
  compressed: Uint8Array;
  uncompressedSize: number;
  crc: number;
  method: 0 | 8;
  dosTime: number;
  dosDate: number;
  localHeaderOffset: number;
}

export async function buildZipBytes(entries: ZipEntryInput[]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const prepared: PreparedEntry[] = [];
  let localAreaSize = 0;
  let centralDirSize = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '') || 'file';
    const nameBytes = encoder.encode(cleanName);
    const rawBytes =
      typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = crc32(rawBytes);
    const deflated = await tryDeflateRaw(rawBytes);
    const method: 0 | 8 = deflated ? 8 : 0;
    const compressed = deflated ?? rawBytes;
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime);

    prepared.push({
      nameBytes,
      compressed,
      uncompressedSize: rawBytes.length,
      crc,
      method,
      dosTime,
      dosDate,
      localHeaderOffset: localAreaSize,
    });

    localAreaSize += 30 + nameBytes.length + compressed.length;
    centralDirSize += 46 + nameBytes.length;
  }

  const totalSize = localAreaSize + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const utf8Flag = 0x0800;

  // Local file headers + file data
  for (const item of prepared) {
    const p = item.localHeaderOffset;
    view.setUint32(p + 0, 0x04034b50, true); // Local file header signature
    view.setUint16(p + 4, 20, true); // Version needed (2.0)
    view.setUint16(p + 6, utf8Flag, true); // General purpose bit flag (UTF-8)
    view.setUint16(p + 8, item.method, true); // Compression method
    view.setUint16(p + 10, item.dosTime, true);
    view.setUint16(p + 12, item.dosDate, true);
    view.setUint32(p + 14, item.crc, true);
    view.setUint32(p + 18, item.compressed.length, true);
    view.setUint32(p + 22, item.uncompressedSize, true);
    view.setUint16(p + 26, item.nameBytes.length, true);
    view.setUint16(p + 28, 0, true); // Extra field length
    out.set(item.nameBytes, p + 30);
    out.set(item.compressed, p + 30 + item.nameBytes.length);
  }

  // Central directory headers
  let cdOffset = localAreaSize;
  for (const item of prepared) {
    view.setUint32(cdOffset + 0, 0x02014b50, true); // Central directory signature
    view.setUint16(cdOffset + 4, 20, true); // Version made by
    view.setUint16(cdOffset + 6, 20, true); // Version needed
    view.setUint16(cdOffset + 8, utf8Flag, true); // UTF-8 flag
    view.setUint16(cdOffset + 10, item.method, true);
    view.setUint16(cdOffset + 12, item.dosTime, true);
    view.setUint16(cdOffset + 14, item.dosDate, true);
    view.setUint32(cdOffset + 16, item.crc, true);
    view.setUint32(cdOffset + 20, item.compressed.length, true);
    view.setUint32(cdOffset + 24, item.uncompressedSize, true);
    view.setUint16(cdOffset + 28, item.nameBytes.length, true);
    view.setUint16(cdOffset + 30, 0, true); // Extra field length
    view.setUint16(cdOffset + 32, 0, true); // File comment length
    view.setUint16(cdOffset + 34, 0, true); // Disk number start
    view.setUint16(cdOffset + 36, 0, true); // Internal file attributes
    view.setUint32(cdOffset + 38, 0, true); // External file attributes
    view.setUint32(cdOffset + 42, item.localHeaderOffset, true);
    out.set(item.nameBytes, cdOffset + 46);
    cdOffset += 46 + item.nameBytes.length;
  }

  // End of central directory record (EOCD)
  view.setUint32(cdOffset + 0, 0x06054b50, true);
  view.setUint16(cdOffset + 4, 0, true); // Disk number
  view.setUint16(cdOffset + 6, 0, true); // Disk with central dir
  view.setUint16(cdOffset + 8, prepared.length, true); // Entries on disk
  view.setUint16(cdOffset + 10, prepared.length, true); // Total entries
  view.setUint32(cdOffset + 12, centralDirSize, true);
  view.setUint32(cdOffset + 16, localAreaSize, true);
  view.setUint16(cdOffset + 20, 0, true); // Comment length

  return out;
}

export async function createZipBlob(entries: ZipEntryInput[]): Promise<Blob> {
  const bytes = await buildZipBytes(entries);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'application/zip' });
}
