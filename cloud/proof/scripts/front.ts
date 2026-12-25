import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { bucketKeys, deleteWorker, prefix, putWorker } from "./account.ts";
import { bundleWorker } from "./builds.ts";

/**
 * The zone has no certificate for `walks.<sites domain>`, which costs money. So a Worker passes on
 * what somebody asks for there, and the edge gets the same request as it would from its route.
 * Without keys for R2's S3 API, the same Worker answers for that.
 */
export async function openFront(scenario: string, domains: readonly string[]) {
  const worker = `${prefix}-front-${scenario}`;
  const key = randomBytes(16).toString("hex");
  const address = await putWorker(worker, await bundleWorker("front"), [
    { type: "service", name: "EDGE", service: `${prefix}-edge` },
    { type: "r2_bucket", name: "BUILDS", bucket_name: `${prefix}-builds` },
    { type: "secret_text", name: "KEY", text: key },
  ]);
  const passOn: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { hostname } = new URL(request.url);
    const isForUs =
      domains.some((domain) => hostname.endsWith(`.${domain}`)) ||
      (!bucketKeys && hostname.endsWith(".r2.cloudflarestorage.com"));
    if (!isForUs) return fetch(request);
    const passed = new Request(address, request);
    passed.headers.set("Pakshi-Try-Url", request.url);
    passed.headers.set("Pakshi-Try-Key", key);
    for (;;) {
      const answer = await fetch(passed.clone(), { redirect: "manual" });
      if (answer.headers.has("Pakshi-Try-Front")) return answer;
      // For a while, a few of Cloudflare's servers don't know a new Worker, and nothing got there.
      await setTimeout(1000);
    }
  };
  return { passOn, close: () => deleteWorker(worker) };
}
