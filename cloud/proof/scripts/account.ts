import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { observability, workerCompatibility } from "@repo/definition/hosting";
import { type ApiCall, at, call, Cloudflare, Credentials } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** The owner's personal account. The proof never touches another one. */
export const account = "34c911069f69b7cc1f38573958c3db45";
export const prefix = "pakshitrycloud";

const supplied = process.env["CLOUDFLARE_API_TOKEN"];
if (!supplied) throw new Error("Set CLOUDFLARE_API_TOKEN for the trial account.");
export const token = supplied;

export const ask = <A>(
  answer: Schema.Codec<A, unknown>,
  method: ApiCall<A>["method"],
  path: ApiCall<A>["path"],
  permission: ApiCall<A>["permission"],
  options: Pick<ApiCall<A>, "body" | "query"> = {},
) =>
  call({
    answer,
    method,
    path,
    permission,
    doing: `${method} ${path.text}`,
    once: true,
    ...options,
  }).pipe(
    Effect.provide(Cloudflare.layer),
    Effect.provideService(Credentials, { token: Effect.succeed(Redacted.make(token)) }),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  );

const inAccount = at`/accounts/${account}`;
const scripts = "Workers Scripts: Edit";
const dns = "DNS: Edit";
const routes = "Workers Routes: Edit";
const kv = "Workers KV Storage: Edit";

/** Uploads a Worker that isn't in a dispatch namespace, and gives its address. */
export async function putWorker(
  name: string,
  code: string,
  bindings: readonly { readonly [key: string]: string }[],
) {
  const form = new FormData();
  const metadata = {
    main_module: "worker.js",
    compatibility_date: workerCompatibility.compatibilityDate,
    compatibility_flags: workerCompatibility.compatibilityFlags,
    observability,
    bindings,
  };
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.set("worker.js", new File([code], "worker.js", { type: "application/javascript+module" }));
  const script = at`${inAccount}/workers/scripts/${name}`;
  await ask(Schema.Unknown, "PUT", script, scripts, { body: form });
  await ask(Schema.Unknown, "POST", at`${script}/subdomain`, scripts, { body: { enabled: true } });
  const { subdomain } = await ask(
    Schema.Struct({ subdomain: Schema.String }),
    "GET",
    at`${inAccount}/workers/subdomain`,
    scripts,
  );
  return `https://${name}.${subdomain}.workers.dev`;
}
export const deleteWorker = (name: string) =>
  ask(Schema.Unknown, "DELETE", at`${inAccount}/workers/scripts/${name}`, scripts, {
    query: { force: "true" },
  });

const Zones = Schema.Array(Schema.Struct({ id: Schema.String }));
const Made = Schema.Struct({ id: Schema.String });

export async function findZone() {
  const [zone] = await ask(Zones, "GET", at`/zones`, "Zone: Read", {
    query: { name: "arishi.dev", "account.id": account },
  });
  if (!zone) throw new Error("The account doesn't have arishi.dev.");
  return zone.id;
}

/** Sets a TXT record in `arishi.dev` for a while, as a customer does in their own DNS. */
export async function withText<A>(name: string, value: string, work: () => Promise<A>) {
  const records = at`/zones/${await findZone()}/dns_records`;
  const record = { type: "TXT", name, content: `"${value}"` };
  const { id } = await ask(Made, "POST", records, dns, { body: record });
  try {
    return await work();
  } finally {
    await ask(Schema.Unknown, "DELETE", at`${records}/${id}`, dns);
  }
}

/** Points a hostname of `arishi.dev` at the edge, which Cloudflare for SaaS does for customers. */
async function connectHostname(hostname: string, edge: string) {
  const inZone = at`/zones/${await findZone()}`;
  const record = { type: "AAAA", name: hostname, content: "100::", proxied: true };
  const { id: recordId } = await ask(Made, "POST", at`${inZone}/dns_records`, dns, {
    body: record,
  });
  const { id: routeId } = await ask(Made, "POST", at`${inZone}/workers/routes`, routes, {
    body: { pattern: `${hostname}/*`, script: edge },
  });
  return async () => {
    await ask(Schema.Unknown, "DELETE", at`${inZone}/workers/routes/${routeId}`, routes);
    await ask(Schema.Unknown, "DELETE", at`${inZone}/dns_records/${recordId}`, dns);
  };
}

/**
 * What somebody gets at a hostname. This computer's own resolver can remember for half an hour that
 * a name has no address, so it isn't asked.
 */
export async function openHostname(
  hostname: string,
  path = "/",
  {
    headers = {},
    body,
  }: { readonly headers?: Record<string, string>; readonly body?: string } = {},
) {
  const { stdout } = await promisify(execFile)("curl", [
    "-s",
    "-m",
    "10",
    "-w",
    "\n%{http_code}",
    "--doh-url",
    "https://1.1.1.1/dns-query",
    ...Object.entries(headers).flatMap(([name, value]) => ["-H", `${name}: ${value}`]),
    ...(body === undefined ? [] : ["--data-binary", body]),
    `https://${hostname}${path}`,
  ]).catch(() => ({ stdout: "\nno answer" }));
  const end = stdout.lastIndexOf("\n");
  return { status: stdout.slice(end + 1), text: stdout.slice(0, end) };
}

/** Lets a project have a hostname of `arishi.dev` for a while. */
export async function withDomain<A>(
  { directory, edge }: { readonly directory: string; readonly edge: string },
  hostname: string,
  project: string,
  work: () => Promise<A>,
) {
  const path = at`${inAccount}/storage/kv/namespaces/${directory}/values/${`domain:${hostname}`}`;
  await ask(Schema.Unknown, "PUT", path, kv, { body: new TextEncoder().encode(project) });
  const disconnect = await connectHostname(hostname, edge);
  try {
    return await work();
  } finally {
    await disconnect();
    await ask(Schema.Unknown, "DELETE", path, kv);
  }
}

/** The `Installation` that the stack printed, found by its names. */
export async function findInstallation() {
  const namespaces = await ask(
    Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    "GET",
    at`${inAccount}/storage/kv/namespaces`,
    kv,
    { query: { per_page: "100" } },
  );
  const directory = namespaces.find(({ title }) => title === `${prefix}-directory`);
  if (!directory) throw new Error("Deploy the stack of cloud/infra first.");
  return {
    prefix,
    edge: `${prefix}-edge`,
    sites: `${prefix}-sites`,
    runtimes: `${prefix}-runtimes`,
    siteCandidates: `${prefix}-site-candidates`,
    previews: `${prefix}-previews`,
    directory: directory.id,
    builds: `${prefix}-builds`,
    sitesDomain: `${prefix}-sites.arishi.dev`,
    studioDomain: `${prefix}-studio.arishi.dev`,
    // The zone has other sites, so the edge can't have all of it.
    domainsZone: null,
  };
}
