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
import { schemaTable } from "@repo/schema-plan";
import { z } from "zod";

import { cloudflareSource } from "./cloudflare.ts";
import { inspectDeployment } from "./inspect.ts";
import {
  backupTables,
  checkoutTables,
  hasFormRetention,
  importSnapshot,
  inspectSnapshot,
} from "./snapshot.ts";
export { cloudflareSource, hasFormRetention, inspectDeployment };

export interface BackupSource {
  readonly databaseId?: string;
  moduleTables?(): Promise<string[]>;
  exportDatabase(
    tables: readonly string[],
  ): Promise<{ bookmark: string; sql: ReadableStream<Uint8Array> }>;
  readObject(key: string): Promise<ReadableStream<Uint8Array>>;
}

const identity = z.strictObject({
  host: z.enum(["standalone", "managed"]),
  project: z.string().min(1),
  environment: z.enum(["production", "preview"]),
  databaseId: z.string().min(1),
  runtimeVersion: z.string().min(1),
  deployment: z.int().positive(),
});
export type BackupIdentity = z.infer<typeof identity>;

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const currentFormat = 5;
const manifest = z.strictObject({
  format: z.literal([1, 2, 3, 4, currentFormat]),
  identity,
  buildId: digest,
  bookmark: z.string().min(1),
  createdAt: z.iso.datetime(),
  counts: z.record(z.string(), z.int().nonnegative()),
  checksums: z.record(z.string(), digest),
  objects: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
});
type Manifest = z.infer<typeof manifest>;
export type BackupReport = Omit<Manifest, "format" | "checksums">;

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
    const { identity, buildId, bookmark, createdAt, counts, objects, bytes: size } = result;
    return { identity, buildId, bookmark, createdAt, counts, objects, bytes: size };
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

async function copyObjects(
  path: string,
  keys: Map<string, number | null>,
  read: (key: string) => Promise<AsyncIterable<Uint8Array>>,
) {
  const checksums: Record<string, string> = {};
  let bytes = 0;
  for (const [key, size] of keys) {
    const file = join(path, key);
    mkdirSync(dirname(file), { mode: 0o700, recursive: true });
    const result = await transfer(await read(key), file, size ?? 2 * 1024 * 1024);
    if (!result.bytes || (size !== null && size !== result.bytes))
      throw new Error("An object is missing or incomplete.");
    bytes += result.bytes;
    checksums[key] = result.sha256;
  }
  return { bytes, checksums };
}

export async function createBackup(options: {
  directory: string;
  identity: BackupIdentity;
  build: ReleaseBuild;
  source: BackupSource;
}) {
  const { source, directory } = options;
  const target = identity.parse(options.identity);
  if (source.databaseId !== undefined && source.databaseId !== target.databaseId)
    throw new Error("Backup source and deployment database differ.");
  return publish(directory, async (path) => {
    const data = encodeBuild(options.build);
    const build = decodeBuild(data);
    writeFileSync(join(path, release), data, privateFile);
    const file = join(path, database);
    const { forms, content, data: records } = build.config;
    const moduleTables = await source.moduleTables?.();
    let format: Manifest["format"] =
      forms && moduleTables && !hasFormRetention(moduleTables) ? 2 : 3;
    if (build.config.extensions && !moduleTables) throw new Error("Cannot list module tables.");
    const checkout = moduleTables?.some((table) => checkoutTables.has(table));
    const revisions =
      moduleTables?.includes("collection_revisions") ||
      moduleTables?.includes("collection_release");
    const collections =
      (content || records) && (revisions || !moduleTables || moduleTables.includes(schemaTable));
    if (checkout || collections) {
      if (format === 2) throw new Error("This backup requires a complete Forms schema.");
      format = checkout || revisions ? currentFormat : 4;
    }
    const tables = backupTables(build, format, moduleTables);
    const { bookmark, sql } = await source.exportDatabase(tables);
    await importSnapshot(file, tables, sql);
    chmodSync(file, 0o400);
    const { counts, objects } = inspectSnapshot(file, tables);
    const { bytes, checksums } = await copyObjects(path, objects, (key) => source.readObject(key));
    checksums[database] = (await transfer(localStream(file))).sha256;
    checksums[release] = checksum(data);
    return manifest.parse({
      format,
      identity: target,
      buildId: build.id,
      bookmark,
      createdAt: new Date().toISOString(),
      counts,
      objects: objects.size,
      bytes,
      checksums,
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
    const expected = manifest.parse(JSON.parse(bytes.toString()));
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
    const { counts, objects } = inspectSnapshot(
      file,
      backupTables(build, expected.format, inventory),
    );
    if (!isDeepStrictEqual(counts, expected.counts) || objects.size !== expected.objects)
      throw new Error("The restored counts differ from the manifest.");
    const copied = await copyObjects(path, objects, async (key) =>
      localStream(archivePath(root, key)),
    );
    const verified = { ...copied.checksums, [database]: copy.sha256, [release]: checksum(data) };
    if (!isDeepStrictEqual(verified, expected.checksums) || copied.bytes !== expected.bytes)
      throw new Error("Invalid object checksums or size.");
    return expected;
  });
}

export type Operation =
  | { action: "inspect"; reference?: string }
  | { action: "backup"; directory: string };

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
      identity,
      build,
      source: cloudflareSource(target),
    });
  }
  const report = await inspectDeployment({ ...target, build, ...operation });
  return { identity, buildId: build.id, ...report };
}
