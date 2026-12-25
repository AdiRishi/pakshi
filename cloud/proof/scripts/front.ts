import { randomBytes } from "node:crypto";

import { deleteWorker, prefix, putWorker } from "./account.ts";

const headers = { url: "Pakshi-Try-Url", key: "Pakshi-Try-Key" };
const key = randomBytes(16).toString("hex");

const code = `export default {
  fetch(request, env) {
    const { headers } = request;
    if (headers.get("${headers.key}") !== "${key}") return new Response("Not found", { status: 404 });
    return env.EDGE.fetch(new Request(headers.get("${headers.url}"), request));
  },
};`;

/**
 * The zone has no certificate for `walks.<sites domain>`, which costs money. So a Worker passes on
 * what somebody asks for there, and the edge gets the same request as it would from its route.
 */
export async function openFront(scenario: string, domains: readonly string[]) {
  const worker = `${prefix}-front-${scenario}`;
  const address = await putWorker(worker, code, [
    { type: "service", name: "EDGE", service: `${prefix}-edge` },
  ]);
  const passOn: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const { hostname } = new URL(request.url);
    if (!domains.some((domain) => hostname.endsWith(`.${domain}`))) return fetch(request);
    const passed = new Request(address, request);
    passed.headers.set(headers.url, request.url);
    passed.headers.set(headers.key, key);
    return fetch(passed, { redirect: "manual" });
  };
  return { passOn, close: () => deleteWorker(worker) };
}
