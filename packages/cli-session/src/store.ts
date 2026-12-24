import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { cloudOrigin } from "@repo/cloud-client";
import { cliTokenSchema } from "@repo/cloud-contract";
import { projectSchema } from "@repo/domains";
import { z } from "zod";

const credential = z.union([cliTokenSchema, z.string().regex(/^[0-9a-f]{64}$/u)]);

function directory(root: string, folder: "cloud" | "projects", create: boolean) {
  const base = join(realpathSync(root), ".pakshi");
  const path = join(base, folder);
  for (const current of [base, path]) {
    if (create) mkdirSync(current, { recursive: true, mode: 0o700 });
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) continue;
    if (!entry.isDirectory()) throw new Error("Pakshi state must use real directories.");
    if (current === path && folder === "cloud" && (entry.mode & 0o077) !== 0) {
      throw new Error("The Cloud session directory must be private (mode 0700).");
    }
  }
  return path;
}

function key(origin: string) {
  return createHash("sha256").update(cloudOrigin(origin)).digest("hex");
}

async function read(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return;
  if (!file.isFile() || (file.mode & 0o077) !== 0) {
    throw new Error("Pakshi state must be a private regular file (mode 0600).");
  }
  return (await readFile(path, "utf8")).trim();
}

async function write(path: string, value: string) {
  const temporary = join(dirname(path), randomUUID());
  await writeFile(temporary, value + "\n", { flag: "wx", mode: 0o600 });
  try {
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function selectedOrigin(origin?: string) {
  const configured = origin ?? process.env.PAKSHI_CLOUD_ORIGIN;
  if (configured) return cloudOrigin(configured);
  if (!process.env.PAKSHI_CLOUD_TOKEN) {
    const active = await read(join(directory(homedir(), "cloud", false), "origin"));
    if (active) return cloudOrigin(active);
  }
  throw new Error("Set PAKSHI_CLOUD_ORIGIN or pass --origin with the Cloud control address.");
}

export async function cloudSession(origin?: string, cwd = process.cwd()) {
  const base = await selectedOrigin(origin);
  const name = key(base);
  const project = await read(join(directory(cwd, "projects", false), name));
  if (project !== undefined && !projectSchema.safeParse(project).success)
    throw new Error("The saved project ID is invalid.");
  let token = process.env.PAKSHI_CLOUD_TOKEN;
  if (token !== undefined) {
    const configured = process.env.PAKSHI_CLOUD_ORIGIN;
    if (configured && base !== cloudOrigin(configured))
      throw new Error("The supplied Cloud credential belongs to a different origin.");
    if (!credential.safeParse(token).success) throw new Error("Invalid PAKSHI_CLOUD_TOKEN.");
  } else {
    token = await read(join(directory(homedir(), "cloud", false), name));
    if (token !== undefined && !cliTokenSchema.safeParse(token).success)
      throw new Error("The saved Cloud session is invalid.");
  }
  return { origin: base, project, token };
}

export async function linkProject(origin: string, project: string, cwd = process.cwd()) {
  const name = key(origin);
  await write(join(directory(cwd, "projects", true), name), projectSchema.parse(project));
}

/** Forgets which project a folder belongs to, if it's this one. */
export async function unlinkProject(origin: string, project: string, cwd = process.cwd()) {
  const link = join(directory(cwd, "projects", false), key(origin));
  if ((await read(link)) === project) await rm(link);
}

export async function saveSession(origin: string, token: string) {
  const dir = directory(homedir(), "cloud", true);
  await write(join(dir, key(origin)), token);
  await write(join(dir, "origin"), origin);
}

export async function forgetSession(origin: string) {
  const session = join(directory(homedir(), "cloud", false), key(origin));
  await rm(session, { force: true });
  await rm(session + ".header", { force: true });
}

/** Saves the header that lets `curl` call the staff API as the person who signed in. */
export async function saveStaffHeader(origin: string) {
  const { token } = await cloudSession(origin);
  const path = join(directory(homedir(), "cloud", true), key(origin) + ".header");
  await write(path, `Authorization: Bearer ${token}`);
  return path;
}

export async function savePrivateFile(value: string) {
  const path = join(directory(homedir(), "cloud", true), "secret-" + randomUUID() + ".txt");
  await writeFile(path, value + "\n", { flag: "wx", mode: 0o600 });
  return path;
}
