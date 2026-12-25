import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

import { workerCompatibility } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

/** The owner's personal account. The proof never touches another one. */
export const account = "34c911069f69b7cc1f38573958c3db45";
export const prefix = "pakshi-try-cloud";

const readJson = <A>(text: string, schema: Schema.Codec<A, unknown>) =>
  Schema.decodeUnknownSync(schema)(JSON.parse(text));

/** The token of whoever is signed in with `cf`. */
function readToken() {
  const who = execFileSync("cf", ["auth", "whoami"], { encoding: "utf8" });
  const { authSource } = readJson(who, Schema.Struct({ authSource: Schema.String }));
  const [, file = ""] = /from (.+\.json)/u.exec(authSource) ?? [];
  return readJson(readFileSync(file, "utf8"), Schema.Struct({ oauth_token: Schema.String }))
    .oauth_token;
}
export const token = readToken();

/**
 * Keys for R2's S3 API, which only the owner can make: in the dashboard under R2, "Manage API
 * tokens", with "Object Read & Write" for the bucket `pakshi-try-cloud-builds` alone.
 */
const { BUCKET_KEY_ID, BUCKET_KEY_SECRET } = process.env;
export const bucketKeys =
  BUCKET_KEY_ID && BUCKET_KEY_SECRET ? { id: BUCKET_KEY_ID, secret: BUCKET_KEY_SECRET } : null;

/** `fetch` sends the type of a blob along. */
export const json = (text: string) => new Blob([text], { type: "application/json" });

/** Asks Cloudflare's API for what `cloud/projects` has no need for. */
export async function ask<A>(
  answer: Schema.Codec<A, unknown>,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: FormData | Blob,
) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(body !== undefined && { body }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} gave ${response.status}: ${text}`);
  return readJson(text, Schema.Struct({ result: answer })).result;
}
const inAccount = `/accounts/${account}`;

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
    observability: { enabled: true },
    bindings,
  };
  form.set("metadata", json(JSON.stringify(metadata)));
  form.set("worker.js", new File([code], "worker.js", { type: "application/javascript+module" }));
  const script = `${inAccount}/workers/scripts/${name}`;
  await ask(Schema.Unknown, "PUT", script, form);
  await ask(Schema.Unknown, "POST", `${script}/subdomain`, json(`{ "enabled": true }`));
  const { subdomain } = await ask(
    Schema.Struct({ subdomain: Schema.String }),
    "GET",
    `${inAccount}/workers/subdomain`,
  );
  return `https://${name}.${subdomain}.workers.dev`;
}
export const deleteWorker = (name: string) =>
  ask(Schema.Unknown, "DELETE", `${inAccount}/workers/scripts/${name}?force=true`);

const Rows = Schema.Array(
  Schema.Struct({ results: Schema.Array(Schema.Record(Schema.String, Schema.Json)) }),
);
/** Reads the database of a project. */
export async function query(database: string, sql: string) {
  const all = await ask(
    Schema.Array(Schema.Struct({ uuid: Schema.String, name: Schema.String })),
    "GET",
    `${inAccount}/d1/database?name=${database}`,
  );
  // The filter also finds the database of its search.
  const found = all.find(({ name }) => name === database);
  const answer = await ask(
    Rows,
    "POST",
    `${inAccount}/d1/database/${found?.uuid}/query`,
    json(JSON.stringify({ sql })),
  );
  return answer[0]?.results ?? [];
}

const Zones = Schema.Array(Schema.Struct({ id: Schema.String }));
const Made = Schema.Struct({ id: Schema.String });

export async function findZone() {
  const [zone] = await ask(Zones, "GET", `/zones?name=arishi.dev&account.id=${account}`);
  if (!zone) throw new Error("The account doesn't have arishi.dev.");
  return zone.id;
}

/** Sets a TXT record in `arishi.dev` for a while, as a customer does in their own DNS. */
export async function withText<A>(name: string, value: string, work: () => Promise<A>) {
  const records = `/zones/${await findZone()}/dns_records`;
  const record = json(JSON.stringify({ type: "TXT", name, content: `"${value}"` }));
  const { id } = await ask(Made, "POST", records, record);
  try {
    return await work();
  } finally {
    await ask(Schema.Unknown, "DELETE", `${records}/${id}`);
  }
}

/** Points a hostname of `arishi.dev` at the edge, which Cloudflare for SaaS does for customers. */
async function connectHostname(hostname: string, edge: string) {
  const inZone = `/zones/${await findZone()}`;
  const record = { type: "AAAA", name: hostname, content: "100::", proxied: true };
  const { id: recordId } = await ask(
    Made,
    "POST",
    `${inZone}/dns_records`,
    json(JSON.stringify(record)),
  );
  const { id: routeId } = await ask(
    Made,
    "POST",
    `${inZone}/workers/routes`,
    json(JSON.stringify({ pattern: `${hostname}/*`, script: edge })),
  );
  return async () => {
    await ask(Schema.Unknown, "DELETE", `${inZone}/workers/routes/${routeId}`);
    await ask(Schema.Unknown, "DELETE", `${inZone}/dns_records/${recordId}`);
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

/** What `setDomain` writes. The zone has no Cloudflare for SaaS, so that can only be tried in part. */
const writeDomain = (directory: string, hostname: string, project: string) =>
  ask(
    Schema.Unknown,
    "PUT",
    `${inAccount}/storage/kv/namespaces/${directory}/values/${encodeURIComponent(`domain:${hostname}`)}`,
    new Blob([project]),
  );
const deleteDomain = (directory: string, hostname: string) =>
  ask(
    Schema.Unknown,
    "DELETE",
    `${inAccount}/storage/kv/namespaces/${directory}/values/${encodeURIComponent(`domain:${hostname}`)}`,
  );

/** Lets a project have a hostname of `arishi.dev` for a while. */
export async function withDomain<A>(
  { directory, edge }: { readonly directory: string; readonly edge: string },
  hostname: string,
  project: string,
  work: () => Promise<A>,
) {
  await writeDomain(directory, hostname, project);
  const disconnect = await connectHostname(hostname, edge);
  try {
    return await work();
  } finally {
    await disconnect();
    await deleteDomain(directory, hostname);
  }
}

/** The `Installation` that the stack printed, found by its names. */
export async function findInstallation() {
  const namespaces = await ask(
    Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    "GET",
    `${inAccount}/storage/kv/namespaces?per_page=100`,
  );
  const directory = namespaces.find(({ title }) => title === `${prefix}-directory`);
  if (!directory) throw new Error("Deploy the stack of cloud/infra first.");
  return {
    prefix,
    edge: `${prefix}-edge`,
    sites: `${prefix}-sites`,
    runtimes: `${prefix}-runtimes`,
    siteCandidates: `${prefix}-site-candidates`,
    runtimeCandidates: `${prefix}-runtime-candidates`,
    previews: `${prefix}-previews`,
    directory: directory.id,
    builds: `${prefix}-builds`,
    sitesDomain: `${prefix}-sites.arishi.dev`,
    studioDomain: `${prefix}-studio.arishi.dev`,
    // The zone has other sites, so the edge can't have all of it.
    domainsZone: null,
  };
}
