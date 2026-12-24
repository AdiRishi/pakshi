import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { decodeBuild, encodeBuild, type ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

import { cloudflareSource } from "./cloudflare.ts";
import { inspectDeployment } from "./inspect.ts";
import { backupTables, importSnapshot, inspectSnapshot, requiredFiles } from "./snapshot.ts";
export { printReport } from "./report.ts";
export { cloudflareSource, inspectDeployment };
export { cloudflareStore, staffQuery } from "./cloudflare.ts";
export { openArchive, type LiveArchive, type LiveStore } from "./live.ts";

const staffMember = z.strictObject({
  name: z.string(),
  email: z.string(),
  owner: z.boolean(),
  permissions: z.array(z.string()),
});
export type StaffMember = z.infer<typeof staffMember>;

export interface BackupSource {
  readonly databaseId?: string;
  moduleTables?(): Promise<string[]>;
  /** Who can open Studio. */
  staff?(): Promise<readonly StaffMember[]>;
  exportDatabase(
    tables: readonly string[],
  ): Promise<{ bookmark: string; sql: ReadableStream<Uint8Array> }>;
  /** Lists the private bucket, where every key starts with the name of its module and a slash. */
  listFiles(prefix?: string): Promise<readonly { readonly key: string; readonly size: number }[]>;
  /** `null` if the bucket does not have the file. */
  readFile(key: string): Promise<ReadableStream<Uint8Array> | null>;
}

const identity = z.strictObject({
  host: z.enum(["standalone", "managed"]),
  project: z.string().min(1),
  /** Pakshi Cloud keeps its own names of these to itself. */
  databaseId: z.string().min(1).optional(),
  runtimeVersion: z.string().min(1).optional(),
  deployment: z.int().positive(),
});
export type BackupIdentity = z.infer<typeof identity>;

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
/** From the first release on, every backup stays restorable, so a new field has to be optional. */
const manifest = z.strictObject({
  format: z.literal(5),
  identity,
  /** Whether the site sends real email. */
  mode: z.enum(["production", "simulated"]),
  buildId: digest,
  bookmark: z.string().min(1),
  createdAt: z.iso.datetime(),
  counts: z.record(z.string(), z.int().nonnegative()),
  checksums: z.record(z.string(), digest),
  objects: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
  /** How many private files each module has in the archive. */
  files: z.record(z.string(), z.int().nonnegative()),
  /** Files that the modules' rows need but the bucket did not have. */
  missing: z.array(z.string()),
  /** So that somebody can invite them again. Their accounts are not in the archive. */
  staff: z.array(staffMember).optional(),
});
type Manifest = z.infer<typeof manifest>;
export type BackupReport = Omit<Manifest, "format" | "checksums" | "staff">;

function readManifest(bytes: Buffer) {
  const { data } = manifest.safeParse(JSON.parse(bytes.toString()));
  if (!data)
    throw new Error(
      "Another version of Pakshi made this backup, and this one can't read it. Install the version of @pakshi/cli that made it, or the newest one, and run the command again.",
    );
  return data;
}

const database = "database.sqlite";
const release = "build.pakshi";
const privateFile = { flag: "wx", mode: 0o400 };

function checksum(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function checkDestination(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw new Error("Choose a new directory for recovery.");
}

async function publish(
  directory: string,
  prepare: (path: string) => Promise<Manifest>,
): Promise<BackupReport> {
  const destination = resolve(directory);
  checkDestination(destination);
  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const path = mkdtempSync(join(parent, ".recovery-"));
  try {
    const result = await prepare(path);
    const bytes = Buffer.from(JSON.stringify(result, null, 2) + "\n");
    writeFileSync(join(path, "manifest.json"), bytes, privateFile);
    writeFileSync(join(path, "manifest.sha256"), checksum(bytes), privateFile);
    checkDestination(destination);
    renameSync(path, destination);
    const { identity, mode, buildId, bookmark, createdAt, counts, objects, files, missing } =
      result;
    return {
      identity,
      mode,
      buildId,
      bookmark,
      createdAt,
      counts,
      objects,
      bytes: result.bytes,
      files,
      missing,
    };
  } catch (error) {
    rmSync(path, { recursive: true, force: true });
    throw error;
  }
}

function archivePath(archive: string, key: string) {
  const file = join(archive, key);
  if (realpathSync(file) !== file || !lstatSync(file).isFile())
    throw new Error("Expected an ordinary archive file.");
  return file;
}

function localStream(file: string) {
  return createReadStream(file, { fd: openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW) });
}

async function transfer(stream: AsyncIterable<Uint8Array>, destination?: string, limit = Infinity) {
  const hash = createHash("sha256");
  const fd = destination ? openSync(destination, "wx", 0o400) : undefined;
  let bytes = 0;
  try {
    for await (const chunk of stream) {
      bytes += chunk.byteLength;
      if (bytes > limit) throw new Error("Object exceeds the expected size.");
      hash.update(chunk);
      if (fd !== undefined) writeFileSync(fd, chunk);
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return { bytes, sha256: hash.digest("hex") };
}

const moduleFile = /^([a-z][a-z0-9-]*)\/(.*)$/su;

/**
 * Where an archive keeps a module's file. A module can use any key, so everything after its
 * name becomes one file name that cannot leave the folder or clash with another key.
 */
function filePath(key: string) {
  const [, module, name] = moduleFile.exec(key) ?? [];
  if (module === undefined || name === undefined) throw new Error("Invalid object key.");
  const encoded = encodeURIComponent(name).replace(/^\.+/u, (dots) => "%2E".repeat(dots.length));
  // File systems allow 255 bytes in a name.
  const safe = encoded && encoded.length <= 255 ? encoded : checksum(Buffer.from(name));
  return `${module}/${safe}`;
}

interface StoredObject {
  readonly key: string;
  /** Relative to the archive. */
  readonly path: string;
  readonly size: number;
  /** `null` if the object is gone. */
  readonly read: () => Promise<AsyncIterable<Uint8Array> | null>;
}

async function copyObjects(directory: string, objects: readonly StoredObject[]) {
  const checksums: Record<string, string> = {};
  let bytes = 0;
  for (const { key, path, size, read } of objects) {
    const body = await read();
    if (!body) continue;
    const file = join(directory, path);
    mkdirSync(dirname(file), { mode: 0o700, recursive: true });
    const result = await transfer(body, file, size);
    if (size !== result.bytes) throw new Error("An object is missing or incomplete.");
    bytes += result.bytes;
    checksums[key] = result.sha256;
  }
  return { bytes, checksums };
}

/** The live site can delete a file between the listing and the download. */
async function readListed(source: BackupSource, key: string) {
  const body = await source.readFile(key);
  if (body) return body;
  const listed = await source.listFiles(key);
  if (listed.some((file) => file.key === key))
    throw new Error(`The private bucket still lists ${key} but did not return it.`);
  return null;
}

export async function createBackup(options: {
  directory: string;
  identity: BackupIdentity;
  mode: BackupReport["mode"];
  build: ReleaseBuild;
  source: BackupSource;
}) {
  const { source, directory, mode } = options;
  const target = identity.parse(options.identity);
  if (source.databaseId !== undefined && source.databaseId !== target.databaseId)
    throw new Error("Backup source and deployment database differ.");
  return publish(directory, async (path) => {
    const data = encodeBuild(options.build);
    const build = decodeBuild(data);
    writeFileSync(join(path, release), data, privateFile);
    const file = join(path, database);
    const { modules } = build.config;
    const moduleTables = await source.moduleTables?.();
    if (modules && !moduleTables) throw new Error("Cannot list module tables.");
    const tables = backupTables(moduleTables);
    const staff = await source.staff?.();
    const { bookmark, sql } = await source.exportDatabase(tables);
    await importSnapshot(file, tables, sql);
    chmodSync(file, 0o400);
    const counts = inspectSnapshot(file, tables);
    // Listing after the export finds every file that the exported rows can name.
    const listed = await source.listFiles();
    // A file that an operator put in the bucket by hand belongs to no module.
    const owned = listed.filter(({ key }) => moduleFile.test(key));
    const objects = owned.map(({ key, size }) => ({
      key,
      path: filePath(key),
      size,
      read: () => readListed(source, key),
    }));
    const { bytes, checksums } = await copyObjects(path, objects);
    const copied = Object.keys(checksums);
    const files = Object.fromEntries((modules ?? []).map(({ id }) => [id, 0]));
    for (const key of copied) {
      const module = key.slice(0, key.indexOf("/"));
      files[module] = (files[module] ?? 0) + 1;
    }
    // The site stays live during a backup, so a file can also go after the database export.
    const missing = requiredFiles(file).filter((key) => !Object.hasOwn(checksums, key));
    checksums[database] = (await transfer(localStream(file))).sha256;
    checksums[release] = checksum(data);
    return manifest.parse({
      format: 5,
      identity: target,
      mode,
      buildId: build.id,
      bookmark,
      createdAt: new Date().toISOString(),
      counts,
      objects: copied.length,
      bytes,
      checksums,
      files,
      missing,
      staff,
    });
  });
}

export async function restoreBackup({
  archive,
  directory,
}: {
  archive: string;
  directory: string;
}) {
  if (!lstatSync(archive).isDirectory()) throw new Error("Expected an archive directory.");
  const root = realpathSync(archive);
  let parent = dirname(resolve(directory));
  while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
  const ancestor = realpathSync(parent);
  if (ancestor === root || ancestor.startsWith(root + sep))
    throw new Error("Choose an inspection directory outside the archive.");
  const read = (key: string) => readFileSync(archivePath(root, key));
  return publish(directory, async (path) => {
    const bytes = read("manifest.json");
    if (checksum(bytes) !== read("manifest.sha256").toString())
      throw new Error("Invalid manifest checksum.");
    const expected = readManifest(bytes);
    const data = read(release);
    if (checksum(data) !== expected.checksums[release])
      throw new Error("Invalid release checksum.");
    const build = decodeBuild(data);
    if (build.id !== expected.buildId) throw new Error("The release does not match the manifest.");
    writeFileSync(join(path, release), data, privateFile);
    const file = join(path, database);
    const copy = await transfer(localStream(archivePath(root, database)), file);
    if (copy.sha256 !== expected.checksums[database]) throw new Error("Invalid database checksum.");
    const inventory = Object.keys(expected.counts).map((name) => name.replace(/^evidence_/u, ""));
    const counts = inspectSnapshot(file, backupTables(inventory));
    const files = Object.keys(expected.checksums).filter(
      (key) => key !== database && key !== release,
    );
    if (!isDeepStrictEqual(counts, expected.counts) || files.length !== expected.objects)
      throw new Error("The restored counts differ from the manifest.");
    const copied = await copyObjects(
      path,
      files.map((key) => {
        const location = filePath(key);
        const source = archivePath(root, location);
        const { size } = lstatSync(source);
        return { key, path: location, size, read: async () => localStream(source) };
      }),
    );
    const verified = { ...copied.checksums, [database]: copy.sha256, [release]: checksum(data) };
    if (!isDeepStrictEqual(verified, expected.checksums) || copied.bytes !== expected.bytes)
      throw new Error("Invalid object checksums or size.");
    return expected;
  });
}

/** Makes a checked copy of an archive, and says where each file is in it. */
export async function copyArchive(input: { archive: string; directory: string }) {
  const report = await restoreBackup(input);
  const at = (path: string) => join(input.directory, path);
  const bytes = readFileSync(at("manifest.json"));
  const { checksums, staff = [] } = readManifest(bytes);
  const keys = Object.keys(checksums).filter((key) => key !== database && key !== release);
  return {
    report,
    build: decodeBuild(readFileSync(at(release))),
    database: at(database),
    files: keys.map((key) => ({ key, path: at(filePath(key)) })),
    staff,
    /** Names this archive and no other. */
    digest: checksum(bytes),
  };
}

export type Operation =
  | { action: "inspect"; reference?: string }
  | { action: "backup"; directory: string; mode: BackupReport["mode"] };

export async function readDeployment(
  operation: Operation,
  target: Parameters<typeof cloudflareSource>[0],
  deployment: Omit<BackupIdentity, "databaseId">,
  build: ReleaseBuild,
) {
  const identity = { ...deployment, databaseId: target.databaseId };
  if (operation.action === "backup") {
    return createBackup({
      directory: operation.directory,
      mode: operation.mode,
      identity,
      build,
      source: cloudflareSource(target),
    });
  }
  const report = await inspectDeployment({ ...target, build, ...operation });
  return { identity, buildId: build.id, ...report };
}
