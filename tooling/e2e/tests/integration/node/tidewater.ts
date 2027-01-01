import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { copySite, startDev, workerName } from "./dev-server";

export async function openTidewater() {
  const app = await copySite("tooling/e2e/app", "tooling/e2e");
  const name = workerName(app, "tidewater");
  for (const file of ["pakshi.json", "cloudflare.config.ts"]) {
    const path = join(app, file);
    const config = await readFile(path, "utf8");
    await writeFile(path, config.replaceAll('"tidewater', `"${name}`));
  }
  const { address, see } = await startDev(app);
  const read = async (path: string) => (await fetch(address + path)).text();
  const send = (text: string) =>
    fetch(`${address}/pakshi/forms/enquiries`, {
      method: "POST",
      headers: { Accept: "application/json" },
      // Pakshi takes a form that is sent at once for a program.
      body: new URLSearchParams({ text, "pakshi.waited": "9000" }),
    });

  return { app, address, see, read, send };
}
