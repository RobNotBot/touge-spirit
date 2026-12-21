/** ZIP sin compresión adicional: los JPEG ya están comprimidos. Sin dependencias. */
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const b of data) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export async function makePhotoZip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const locals: BlobPart[] = [], central: BlobPart[] = [];
  let offset = 0, centralSize = 0;
  const encoder = new TextEncoder();
  for (const item of files) {
    const name = encoder.encode(item.name);
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    const crc = crc32(bytes), size = bytes.byteLength;
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x800, true);
    l.setUint16(12, 0x21, true); l.setUint32(14, crc, true);
    l.setUint32(18, size, true); l.setUint32(22, size, true); l.setUint16(26, name.length, true);
    local.set(name, 30);
    locals.push(local.buffer, item.blob);
    const dir = new Uint8Array(46 + name.length);
    const d = new DataView(dir.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true);
    d.setUint16(14, 0x21, true); d.setUint32(16, crc, true); d.setUint32(20, size, true);
    d.setUint32(24, size, true); d.setUint16(28, name.length, true); d.setUint32(42, offset, true);
    dir.set(name, 46); central.push(dir.buffer);
    centralSize += dir.byteLength; offset += local.byteLength + size;
  }
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, centralSize, true); e.setUint32(16, offset, true);
  return new Blob([...locals, ...central, end.buffer], { type: 'application/zip' });
}
export function saveLocalFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
