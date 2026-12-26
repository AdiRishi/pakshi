import { crc32 } from "node:zlib";

import type { FakeDatabase } from "./runtime.ts";

/** What Cloudflare calls the place of a Worker's objects. The key is the one of `databases`. */
export const namespaceOf = (key: string) => `ns${Buffer.from(key).toString("hex")}`;
export const keyOfNamespace = (namespace: string) =>
  Buffer.from(namespace.slice(2), "hex").toString();

/** A bookmark sorts like the moment that it names. */
export const bookmarkOf = (index: number) => String(index).padStart(8, "0");

/** A ZIP whose files are stored as they are, as Cloudflare's export has them. */
function zip(files: readonly (readonly [name: string, bytes: Uint8Array])[]) {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.byteLength, 18);
    header.writeUInt32LE(bytes.byteLength, 22);
    header.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    header.copy(entry, 10, 8, 30);
    entry.writeUInt32LE(at, 42);
    directory.push(entry, Buffer.from(name));
    parts.push(header, Buffer.from(name), Buffer.from(bytes));
    at += 30 + Buffer.byteLength(name) + bytes.byteLength;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).byteLength, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

/**
 * Cloudflare's own copy of an object's database at a bookmark, as a real account gave it on 26 Dec
 * 2026: a ZIP with the database and the bookmark. The copy is behind the object, so the bookmark of
 * now isn't there the first time that somebody asks for it.
 */
export function exportOf(database: FakeDatabase, bookmark: string) {
  const index = Number(bookmark);
  const state = database.past[index];
  if (!state) return null;
  if (database.notExportedYet === index) {
    database.notExportedYet = null;
    return Response.json(
      {
        success: false,
        errors: [
          { code: 10000, message: "Bookmark is not in cold storage yet. Retry in a minute." },
        ],
        result: null,
      },
      { status: 409 },
    );
  }
  return new Response(
    zip([
      ["main.sqlite", state.content],
      ["main.sqlite-wal", new Uint8Array()],
      ["BOOKMARK.txt", new TextEncoder().encode(`${bookmark}\n`)],
    ]),
    { headers: { "Content-Type": "application/zip" } },
  );
}
