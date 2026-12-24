import { Buffer } from "node:buffer";
import { setTimeout as sleep } from "node:timers/promises";

import type { ReleaseBuild } from "@repo/release-format";

async function matches(response: Response, expected?: Uint8Array) {
  if (!expected || response.status !== 200) {
    await response.body?.cancel();
    return response.status === 200 && !expected;
  }
  if (!response.body) return false;
  let offset = 0;
  for await (const chunk of response.body) {
    if (Buffer.compare(chunk, expected.subarray(offset, offset + chunk.byteLength)) !== 0)
      return false;
    offset += chunk.byteLength;
  }
  return offset === expected.byteLength;
}

export async function probe(
  fetch: typeof globalThis.fetch,
  url: URL,
  init: RequestInit,
  expected?: string | Uint8Array,
) {
  const bytes =
    expected instanceof Uint8Array || expected === undefined ? expected : Buffer.from(expected);
  let status: number | undefined;
  // Some Cloudflare locations keep answering with a new Worker's first version for more than a minute.
  for (let attempt = 0; attempt < 120; attempt++) {
    if (attempt > 0) await sleep(1000);
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    }).catch(() => undefined);
    status = response?.status;
    if (!response) continue;
    if (await matches(response, bytes).catch(() => false)) return;
    if (response.status === 400 && url.pathname === "/initialize")
      throw new Error("The Runtime rejected the module configuration.");
  }
  throw new Error(
    `Could not confirm the deployment at ${url.href}. The last request got ${status ? "HTTP " + status : "no response"}.`,
  );
}

interface AssetCheck {
  site: string;
  build: ReleaseBuild;
  headers?: RequestInit["headers"];
  fetch?: typeof globalThis.fetch;
}

export async function verifyAssets({ site, build, headers, fetch = globalThis.fetch }: AssetCheck) {
  const files = build.assets.filter(
    ({ path }) => path.startsWith("assets/") || /\.(?:m?js|css)$/iu.test(path),
  );
  const concurrency = 6;
  for (let start = 0; start < files.length; start += concurrency) {
    await Promise.all(
      files.slice(start, start + concurrency).map(({ path, bytes }) => {
        const url = new URL(site);
        url.pathname = path;
        return probe(fetch, url, headers ? { headers } : {}, bytes);
      }),
    );
  }
}
