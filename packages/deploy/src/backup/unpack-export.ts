import { createReadStream, createWriteStream } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createInflateRaw } from "node:zlib";

/** The files of Cloudflare's export of an object. Nothing else is taken out of the ZIP. */
const wanted = ["main.sqlite", "main.sqlite-wal", "BOOKMARK.txt"];

interface Entry {
  readonly name: string;
  /** 0 is stored as it is, 8 is deflate. */
  readonly method: number;
  readonly packed: number;
  /** The CRC-32 of the file itself. */
  readonly checksum: number;
  /** Where its header begins in the ZIP. */
  readonly at: number;
}

const endOfDirectory = 0x06054b50;
const zip64Locator = 0x07064b50;
const directoryEntry = 0x02014b50;
const zip64Extra = 0x0001;
const overflow = 0xffffffff;

/**
 * Reads the directory at the end of a ZIP. The files of an export are larger than this computer's
 * memory, so only this part is read as a whole.
 */
async function readDirectory(path: string): Promise<readonly Entry[]> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const read = async (from: number, length: number) => {
      const bytes = Buffer.alloc(length);
      await file.read(bytes, 0, length, from);
      return bytes;
    };
    const tailStart = Math.max(0, size - 66_000);
    const tail = await read(tailStart, size - tailStart);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0 || tail.readUInt32LE(end) !== endOfDirectory) throw new Error("It is no ZIP.");
    let count = tail.readUInt16LE(end + 10);
    let length = tail.readUInt32LE(end + 12);
    let start = tail.readUInt32LE(end + 16);
    if (start === overflow || length === overflow || count === 0xffff) {
      const locator = end - 20;
      if (locator < 0 || tail.readUInt32LE(locator) !== zip64Locator)
        throw new Error("Its directory can't be found.");
      const large = await read(Number(tail.readBigUInt64LE(locator + 8)), 56);
      count = Number(large.readBigUInt64LE(32));
      length = Number(large.readBigUInt64LE(40));
      start = Number(large.readBigUInt64LE(48));
    }
    const directory = await read(start, length);
    const entries: Entry[] = [];
    for (let at = 0, seen = 0; seen < count; seen += 1) {
      if (directory.readUInt32LE(at) !== directoryEntry)
        throw new Error("Its directory is broken.");
      const [nameLength, extraLength, commentLength] = [28, 30, 32].map((field) =>
        directory.readUInt16LE(at + field),
      );
      let packed = directory.readUInt32LE(at + 20);
      const unpacked = directory.readUInt32LE(at + 24);
      let header = directory.readUInt32LE(at + 42);
      const nameEnd = at + 46 + (nameLength ?? 0);
      const extraEnd = nameEnd + (extraLength ?? 0);
      // A file of 4 GB or more has its sizes in an extra field, in the order of the fields that overflow.
      for (
        let field = nameEnd;
        field + 4 <= extraEnd;
        field += 4 + directory.readUInt16LE(field + 2)
      ) {
        if (directory.readUInt16LE(field) !== zip64Extra) continue;
        let value = field + 4;
        if (unpacked === overflow) value += 8;
        if (packed === overflow) {
          packed = Number(directory.readBigUInt64LE(value));
          value += 8;
        }
        if (header === overflow) header = Number(directory.readBigUInt64LE(value));
      }
      entries.push({
        name: directory.toString("utf8", at + 46, nameEnd),
        method: directory.readUInt16LE(at + 10),
        packed,
        checksum: directory.readUInt32LE(at + 16),
        at: header,
      });
      at = extraEnd + (commentLength ?? 0);
    }
    return entries;
  } finally {
    await file.close();
  }
}

/** Lets a file through, and fails at its end if it isn't the one that was packed. */
const checked = (name: string, checksum: number) =>
  async function* (bytes: AsyncIterable<Buffer>) {
    let found = 0;
    for await (const some of bytes) {
      found = crc32(some, found);
      yield some;
    }
    if (found !== checksum) throw new Error(`${name} didn't arrive as it was sent.`);
  };

/**
 * Takes the database out of Cloudflare's export of an object, into `folder`, and gives the bookmark
 * of the moment that it shows.
 */
export async function unpackExport(zip: string, folder: string) {
  const entries = await readDirectory(zip);
  const file = await open(zip, "r");
  try {
    for (const { name, method, packed, checksum, at } of entries) {
      if (!wanted.includes(name)) continue;
      const header = Buffer.alloc(30);
      await file.read(header, 0, 30, at);
      const begins = at + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const out = createWriteStream(join(folder, name), { mode: 0o600 });
      const bytes = packed
        ? createReadStream(zip, { start: begins, end: begins + packed - 1 })
        : Readable.from([]);
      const check = checked(name, checksum);
      if (method === 0) await pipeline(bytes, check, out);
      else if (method === 8) await pipeline(bytes, createInflateRaw(), check, out);
      else throw new Error(`${name} is packed in a way that isn't known here.`);
    }
  } finally {
    await file.close();
  }
  if (!entries.some(({ name }) => name === "main.sqlite"))
    throw new Error("It has no database in it.");
  return (await readFile(join(folder, "BOOKMARK.txt"), "utf8")).trim();
}
