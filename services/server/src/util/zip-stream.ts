import { crc32 } from "node:zlib";

export interface ZipFile {
  path: string;
  bytes: Uint8Array;
  modified: Date;
}

const MAX32 = 0xffff_ffff;
const MAX16 = 0xffff;

/** MS-DOS date and time, in UTC: two seconds and the year 1980 are as fine and as early as it gets. */
function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getUTCFullYear());
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

function record(size: number, write: (b: Buffer) => void): Buffer {
  const b = Buffer.alloc(size);
  write(b);
  return b;
}

/**
 * A ZIP that is made while it is sent: one file at a time in memory, however large the whole gets. PDFs don't get
 * smaller by packing them again, so everything is stored as it is. From 4 GB or 65 535 files on it carries the ZIP64
 * records that every current system reads.
 */
export async function* zipStream(files: AsyncIterable<ZipFile> | Iterable<ZipFile>): AsyncGenerator<Uint8Array> {
  const directory: Buffer[] = [];
  let offset = 0;
  for await (const f of files) {
    const name = Buffer.from(f.path, "utf8");
    const crc = crc32(f.bytes);
    const { time, date } = dosTime(f.modified);
    const size = f.bytes.byteLength;
    const local = record(30, (b) => {
      b.writeUInt32LE(0x04034b50, 0);
      b.writeUInt16LE(20, 4);
      b.writeUInt16LE(0x0800, 6); // names are UTF-8
      b.writeUInt16LE(0, 8);
      b.writeUInt16LE(time, 10);
      b.writeUInt16LE(date, 12);
      b.writeUInt32LE(crc, 14);
      b.writeUInt32LE(size, 18);
      b.writeUInt32LE(size, 22);
      b.writeUInt16LE(name.byteLength, 26);
    });
    const far = offset >= MAX32;
    const extra = far
      ? record(12, (b) => {
          b.writeUInt16LE(1, 0);
          b.writeUInt16LE(8, 2);
          b.writeBigUInt64LE(BigInt(offset), 4);
        })
      : Buffer.alloc(0);
    const entry = record(46, (b) => {
      b.writeUInt32LE(0x02014b50, 0);
      b.writeUInt16LE((3 << 8) | 45, 4); // made on a Unix system
      b.writeUInt16LE(far ? 45 : 20, 6);
      b.writeUInt16LE(0x0800, 8);
      b.writeUInt16LE(0, 10);
      b.writeUInt16LE(time, 12);
      b.writeUInt16LE(date, 14);
      b.writeUInt32LE(crc, 16);
      b.writeUInt32LE(size, 20);
      b.writeUInt32LE(size, 24);
      b.writeUInt16LE(name.byteLength, 28);
      b.writeUInt16LE(extra.byteLength, 30);
      b.writeUInt32LE((0o100644 << 16) >>> 0, 38);
      b.writeUInt32LE(far ? MAX32 : offset, 42);
    });
    directory.push(entry, name, extra);
    yield local;
    yield name;
    if (size) yield f.bytes;
    offset += local.byteLength + name.byteLength + size;
  }
  const count = directory.length / 3;
  const central = Buffer.concat(directory);
  yield central;
  if (count >= MAX16 || offset >= MAX32 || central.byteLength >= MAX32) {
    const at = offset + central.byteLength;
    yield record(56, (b) => {
      b.writeUInt32LE(0x06064b50, 0);
      b.writeBigUInt64LE(44n, 4);
      b.writeUInt16LE((3 << 8) | 45, 12);
      b.writeUInt16LE(45, 14);
      b.writeBigUInt64LE(BigInt(count), 24);
      b.writeBigUInt64LE(BigInt(count), 32);
      b.writeBigUInt64LE(BigInt(central.byteLength), 40);
      b.writeBigUInt64LE(BigInt(offset), 48);
    });
    yield record(20, (b) => {
      b.writeUInt32LE(0x07064b50, 0);
      b.writeBigUInt64LE(BigInt(at), 8);
      b.writeUInt32LE(1, 16);
    });
  }
  yield record(22, (b) => {
    b.writeUInt32LE(0x06054b50, 0);
    b.writeUInt16LE(Math.min(count, MAX16), 8);
    b.writeUInt16LE(Math.min(count, MAX16), 10);
    b.writeUInt32LE(Math.min(central.byteLength, MAX32), 12);
    b.writeUInt32LE(Math.min(offset, MAX32), 16);
  });
}
