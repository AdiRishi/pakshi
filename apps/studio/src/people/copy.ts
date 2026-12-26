import { download } from "@repo/ui";

import { api } from "../api.ts";
import type { Person } from "./data.ts";

/** Read one attachment at a time. No temporary staff link belongs in the download. */
export async function downloadCopy({ id, version }: Person, unavailable: string) {
  const { data, files = [] } = await api.call("accounts.copy", { id, version });
  const included = [];
  for (const { id, name, type, url } of files) {
    const address = new URL(url, location.href);
    if (address.origin !== location.origin || !address.pathname.startsWith("/pakshi/files/"))
      throw new Error(unavailable);
    const response = await fetch(address, { redirect: "error" });
    if (!response.ok) throw new Error(unavailable);
    const base64 = new Uint8Array(await response.arrayBuffer()).toBase64();
    included.push({ id, name, type, base64 });
  }
  download({
    name: `person-${id}.json`,
    type: "application/json",
    content: JSON.stringify({ ...data, files: included }, null, 2),
  });
}
