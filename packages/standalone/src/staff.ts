import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Target } from "@repo/deploy";

/** Writes the header that lets this checkout call the staff API. */
export async function saveStaffHeader({ accountId, name }: Target, authorization: string) {
  const directory = resolve(".pakshi/deployments", accountId, name);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const headerFile = join(directory, "staff.header");
  const temporary = headerFile + "." + randomUUID();
  await writeFile(temporary, `Authorization: ${authorization}`, { flag: "wx", mode: 0o600 });
  await rename(temporary, headerFile);
  return { directory, headerFile };
}
