import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { exportOf, keyOfNamespace, namespaceOf } from "./object-export.ts";
import { fakeRuntime, isRuntime, type FakeDatabase } from "./runtime.ts";

export { namespaceOf } from "./object-export.ts";
export { fakeRuntime, liveModulesOf, liveRuntimeOf, noteState, runtimeCode } from "./runtime.ts";

/** The parts of a new version that change what the fake does. */
const NewVersion = Schema.Struct({
  main_module: Schema.String,
  compatibility_date: Schema.String,
  compatibility_flags: Schema.Array(Schema.String),
  modules: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      content_type: Schema.String,
      content_base64: Schema.String,
    }),
  ),
  bindings: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      type: Schema.String,
      text: Schema.optionalKey(Schema.String),
      class_name: Schema.optionalKey(Schema.String),
      service: Schema.optionalKey(Schema.String),
      entrypoint: Schema.optionalKey(Schema.String),
      props: Schema.optionalKey(
        Schema.Struct({
          door: Schema.optionalKey(Schema.String),
          release: Schema.optionalKey(Schema.Int),
          from: Schema.optionalKey(Schema.String),
          site: Schema.optionalKey(Schema.String),
        }),
      ),
      bucket_name: Schema.optionalKey(Schema.String),
      instance_name: Schema.optionalKey(Schema.String),
      workflow_name: Schema.optionalKey(Schema.String),
      version_id: Schema.optionalKey(Schema.String),
    }),
  ),
  annotations: Schema.Struct({ "workers/tag": Schema.String }),
  /** The classes of objects that the code has. */
  exports: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({ type: Schema.Literal("durable-object"), storage: Schema.Literal("sqlite") }),
    ),
  ),
  assets: Schema.optionalKey(
    Schema.Struct({
      jwt: Schema.String,
      config: Schema.Struct({ run_worker_first: Schema.Boolean }),
    }),
  ),
});
type FakeBinding = (typeof NewVersion.Type)["bindings"][number];

const Bodies = {
  worker: Schema.Struct({
    name: Schema.String,
    tags: Schema.Array(Schema.String),
    subdomain: Schema.Struct({ enabled: Schema.Boolean, previews_enabled: Schema.Boolean }),
  }),
  named: Schema.Struct({ name: Schema.String }),
  deployment: Schema.Struct({
    versions: Schema.Array(Schema.Struct({ version_id: Schema.String, percentage: Schema.Int })),
  }),
  manifest: Schema.Struct({
    manifest: Schema.Record(
      Schema.String,
      Schema.Struct({ hash: Schema.String, size: Schema.Int }),
    ),
  }),
  index: Schema.Struct({
    id: Schema.String,
    metadata: Schema.Struct({ worker_domain: Schema.String }),
    custom_metadata: Schema.Array(
      Schema.Struct({ field_name: Schema.String, data_type: Schema.Literal("text") }),
    ),
    cache: Schema.Literal(false),
    public_endpoint_params: Schema.Struct({ enabled: Schema.Literal(false) }),
    index_method: Schema.Struct({ keyword: Schema.Literal(true), vector: Schema.Literal(true) }),
  }),
  workflow: Schema.Struct({ script_name: Schema.String, class_name: Schema.String }),
  domain: Schema.Struct({ hostname: Schema.String, service: Schema.String }),
  logs: Schema.Struct({
    timeframe: Schema.Struct({ from: Schema.Int, to: Schema.Int }),
    parameters: Schema.Struct({
      datasets: Schema.optionalKey(Schema.Array(Schema.String)),
      filters: Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String })),
    }),
  }),
};

export interface FakeVersion extends Omit<typeof NewVersion.Type, "assets"> {
  readonly id: string;
  readonly bindings: readonly FakeBinding[];
  /** Whether the code answers a request for a file. */
  readonly workerFirst: boolean;
  /** The hash of each file by its path. */
  readonly files: ReadonlyMap<string, string>;
}
type Shares = (typeof Bodies.deployment.Type)["versions"];

type FakeWorker = typeof Bodies.worker.Type & {
  readonly versions: FakeVersion[];
  /** Newest first. */
  readonly deployments: Shares[];
  /** How many requests can still meet the deployment before the newest. */
  unsettled: number;
};

interface FakeLog {
  readonly at: number;
  readonly worker: string;
  /** The dispatch namespace that the Worker is in. */
  readonly namespace?: string;
  readonly source: Schema.Json;
  /** Whether it is a part of a trace and no line of a log. */
  readonly isSpan?: true;
}

const token = "a-token-for-tests";
export const accountId = "0123456789abcdef0123456789abcdef";

export const textOf = ({ content_base64 }: FakeVersion["modules"][number]) =>
  Buffer.from(content_base64, "base64").toString("utf8");

/** The code of a version: its entry, and after it the modules that are code too. */
export const codeOf = ({ modules, main_module }: FakeVersion) =>
  modules
    .filter(({ name }) => name.endsWith(".js"))
    .toSorted((a, b) => Number(b.name === main_module) - Number(a.name === main_module))
    .map(textOf)
    .join("\n");
export const bindingOf = ({ bindings }: FakeVersion, name: string) =>
  bindings.find((binding) => binding.name === name);

const refuse = (status: number, code: number, message: string) =>
  Response.json({ success: false, errors: [{ code, message }], result: null }, { status });
const answer = (result: Schema.Json) => Response.json({ success: true, errors: [], result });

/**
 * The connection of a process that dies at one request, before it is done or before its answer
 * arrives. Whatever the process still asks for never happens.
 */
export function dyingConnection(fetch: typeof globalThis.fetch, at: number, applied: boolean) {
  let requests = 0;
  const { promise: died, resolve } = Promise.withResolvers<void>();
  const connection: typeof globalThis.fetch = async (input, init) => {
    requests += 1;
    if (requests < at) return fetch(input, init);
    if (requests === at) {
      if (applied) await fetch(input, init);
      resolve();
    }
    return new Promise(() => {});
  };
  return { fetch: connection, died };
}

/** The empty database that Cloudflare makes with the class of a site's object. */
export const newDatabase = (name: string): FakeDatabase => ({
  name,
  sql: new DatabaseSync(":memory:"),
  past: [],
  releases: [],
  live: null,
  liveRuntime: null,
  key: randomUUID(),
  isResting: false,
  preparedBy: null,
  versionsOf: new Map(),
});

/**
 * A Cloudflare account in memory, with its API and its Workers behind one `fetch`. The rules are
 * those that a real account showed on 25 Dec 2026.
 */
export function fakeAccount() {
  const workers = new Map<string, FakeWorker>();
  /** The database of each site's object, by the name of the Runtime Worker that has its class. */
  const databases = new Map<string, FakeDatabase>();
  const buckets = new Set<string>();
  /** The files of all buckets, by the name of the bucket, a slash and the key. */
  const files = new Map<string, Uint8Array>();
  const widgets = new Map<
    string,
    {
      name: string;
      domains: readonly string[];
      sitekey: string;
      secret: string;
      modified_on: string;
      mode: string;
      clearance_level: string;
    }
  >();
  const indexes = new Map<string, { mark: string; filters: Set<string>; public?: boolean }>();
  /** The Worker that has the class of each one. */
  const workflows = new Map<string, typeof Bodies.workflow.Type>();
  const domains = new Map<string, string>();
  /** The zones of the account, each with its domains that can send email. */
  const zones = new Map([["shop.example", new Set<string>()]]);
  const uploaded = new Set<string>();
  const manifests = new Map<string, ReadonlyMap<string, string>>();
  /** What the Workers have logged, by the name of the Worker. A token may not always read it. */
  const logs: FakeLog[] = [];
  const access = { mayReadLogs: true };
  let ids = 0;
  const newId = () => `id-${(ids += 1)}`;

  const notFound = () => refuse(404, 10007, "This does not exist on your account.");

  function makeVersion(worker: FakeWorker, body: typeof NewVersion.Type, goesLive: boolean) {
    if (body.annotations["workers/tag"].length > 100) return refuse(400, 10021, "Tag too long.");
    const classes = Object.keys(body.exports ?? {});
    const isNew = classes.length > 0 && !databases.has(worker.name);
    // Cloudflare makes a class with the version that goes live, and binds it only after that.
    if (isNew && !goesLive)
      return refuse(403, 100123, "Migrations are not applied until the version is deployed.");
    const bindings: FakeBinding[] = [];
    for (const binding of body.bindings) {
      if (binding.type === "inherit") {
        const source = worker.versions.find(({ id }) => id === binding.version_id);
        const inherited = source && bindingOf(source, binding.name);
        if (!inherited) return refuse(400, 10057, `Can't inherit ${binding.name}.`);
        bindings.push(inherited);
        continue;
      }
      if (binding.type === "service" && !workers.get(binding.service ?? "")?.deployments.length)
        return refuse(400, 10145, `Target script '${binding.service}' has no deployments.`);
      if (
        binding.type === "durable_object_namespace" &&
        !classes.includes(binding.class_name ?? "") &&
        !databases.has(worker.name)
      )
        return refuse(400, 10061, "Cannot create binding for class that is not exported.");
      if (binding.type === "r2_bucket" && !buckets.has(binding.bucket_name ?? ""))
        return refuse(400, 10085, "No such bucket.");
      if (binding.type === "ai_search" && !indexes.has(binding.instance_name ?? ""))
        return refuse(400, 10159, "No such index.");
      bindings.push(binding);
    }
    const { assets, ...rest } = body;
    const files = assets ? manifests.get(assets.jwt) : new Map<string, string>();
    if (!files || [...files.values()].some((hash) => !uploaded.has(hash)))
      return refuse(400, 10021, "The files are not complete.");
    const workerFirst = assets?.config.run_worker_first === true;
    const version: FakeVersion = { ...rest, bindings, files, workerFirst, id: newId() };
    worker.versions.unshift(version);
    if (isNew) databases.set(worker.name, newDatabase(worker.name));
    if (goesLive) {
      worker.deployments.unshift([{ version_id: version.id, percentage: 100 }]);
      worker.unsettled = 5;
    }
    return answer(showVersion(version, false));
  }

  const showVersion = (version: FakeVersion, withCode: boolean): Schema.Json => ({
    id: version.id,
    annotations: version.annotations,
    main_module: version.main_module,
    compatibility_date: version.compatibility_date,
    compatibility_flags: version.compatibility_flags,
    bindings: version.bindings.map(({ name, type, text, class_name, instance_name }) => ({
      name,
      type,
      ...(text !== undefined && type !== "secret_text" && { text }),
      ...(class_name !== undefined && { class_name }),
      ...(type === "durable_object_namespace" && { namespace_id: namespaceOfVersion(version) }),
      ...(instance_name !== undefined && { instance_name }),
    })),
    ...(withCode && { modules: version.modules }),
  });

  const showWorker = ({ name, tags, subdomain }: FakeWorker): Schema.Json => ({
    name,
    tags,
    subdomain: {
      ...subdomain,
      ...(subdomain.enabled && { url: `https://${name}.try.workers.dev` }),
    },
  });

  /** The Worker of a version has the objects, under its own name. */
  const namespaceOfVersion = (version: FakeVersion) =>
    namespaceOf(
      [...workers.values()].find(({ versions }) => versions.includes(version))?.name ?? "",
    );

  async function workersApi(method: string, path: string[], url: URL, request: Request) {
    const [kind, name, part, id] = path;
    if (kind === "durable_objects") {
      const database = databases.get(keyOfNamespace(part ?? ""));
      if (id !== "export" || !database) return notFound();
      return exportOf(database, url.searchParams.get("bookmark") ?? "") ?? notFound();
    }
    const body = <A>(schema: Schema.Codec<A, unknown>) =>
      request.json().then(Schema.decodeUnknownPromise(schema));
    if (kind === "observability") return logsApi(await body(Bodies.logs));
    if (kind === "domains") return domainsApi(method, name, url, request);
    if (kind === "assets") {
      const form = await request.formData();
      for (const hash of form.keys()) uploaded.add(hash);
      const jwt = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      const done = [...(manifests.get(jwt)?.values() ?? [])].every((hash) => uploaded.has(hash));
      return answer(done ? { jwt } : {});
    }
    if (name === undefined) {
      const made = await body(Bodies.worker);
      if (workers.has(made.name)) return refuse(409, 10040, "It already exists.");
      const worker = { ...made, versions: [], deployments: [], unsettled: 0 };
      workers.set(made.name, worker);
      return answer(showWorker(worker));
    }
    const worker = workers.get(name);
    if (!worker) return notFound();
    if (part === undefined) {
      if (method === "GET") return answer(showWorker(worker));
      const users = [...workers.values()].filter(
        ({ name: other, versions }) =>
          other !== name &&
          versions.some(({ bindings }) => bindings.some((b) => b.service === name)),
      );
      if (users.length && url.searchParams.get("force") !== "true")
        return refuse(400, 10142, "It is still referenced by service bindings.");
      workers.delete(name);
      // The objects of a Worker go with it, and their data.
      databases.delete(name);
      for (const [hostname, service] of domains) if (service === name) domains.delete(hostname);
      return answer(null);
    }
    switch (part) {
      case "versions": {
        if (method === "POST")
          return makeVersion(
            worker,
            await body(NewVersion),
            url.searchParams.get("deploy") === "true",
          );
        if (id === undefined)
          return answer(worker.versions.map((version) => showVersion(version, false)));
        const found = worker.versions.find((version) => version.id === id);
        return found
          ? answer(showVersion(found, url.searchParams.get("include") === "modules"))
          : notFound();
      }
      case "deployments": {
        if (method === "GET") {
          let history = worker.deployments;
          if (delayedSwitch?.name === worker.name && delayedSwitch.switched) {
            delayedSwitch = undefined;
            history = history.slice(1);
          }
          return answer({ deployments: history.map((versions) => ({ versions })) });
        }
        const { versions } = await body(Bodies.deployment);
        // A version without the class can be uploaded, and never deployed. The text is the one of a
        // real account on 26 Dec 2026, which showed no number with it.
        const namesClass = ({ version_id }: (typeof versions)[number]) =>
          Object.keys(worker.versions.find(({ id }) => id === version_id)?.exports ?? {}).length >
          0;
        if (databases.has(worker.name) && !versions.every(namesClass))
          return refuse(
            400,
            10021,
            "Durable Object exports reconciliation failed:\n- [provisioned_class_missing_from_config] class 'SiteObject': class 'SiteObject' has a provisioned Durable Object namespace but is not declared in `exports`. Every provisioned class must be declared in `exports` (live or tombstone); silent drift is not permitted.",
          );
        if (delayedSwitch?.name === worker.name && versions.length === 1)
          delayedSwitch.switched = true;
        worker.deployments.unshift(versions);
        worker.unsettled = 5;
        return answer({});
      }
      case "assets-upload-session": {
        const { manifest } = await body(Bodies.manifest);
        const files = new Map(Object.entries(manifest).map(([path, { hash }]) => [path, hash]));
        const jwt = newId();
        manifests.set(jwt, files);
        const wanted = [...new Set(files.values())].filter((hash) => !uploaded.has(hash));
        return answer({ jwt, buckets: wanted.map((hash) => [hash]) });
      }
      default:
        throw new Error(`The fake account doesn't know ${method} ${url.pathname}.`);
    }
  }

  function logsApi({ timeframe, parameters }: typeof Bodies.logs.Type) {
    if (!access.mayReadLogs) return refuse(403, 10000, "Authentication error");
    const valueOf = ({ worker, namespace, source }: FakeLog, key: string) =>
      key === "$metadata.service"
        ? worker
        : key === "$workers.dispatchNamespace"
          ? namespace
          : Schema.is(Schema.JsonObject)(source)
            ? source[key.replace("$metadata.", "")]
            : undefined;
    const { datasets = ["cloudflare-workers", "otel"] } = parameters;
    const all = logs
      .filter(({ isSpan }) => datasets.includes(isSpan ? "otel" : "cloudflare-workers"))
      .filter(({ at }) => at >= timeframe.from && at <= timeframe.to);
    const found = all.filter((log) =>
      parameters.filters.every(({ key, value }) =>
        value.split(",").some((one) => one === valueOf(log, key)),
      ),
    );
    // Lines of one millisecond have one ID, also those of other Workers, and Cloudflare gives them along.
    const events = all
      .filter(({ at }) => found.some((one) => one.at === at))
      .map(({ at, worker, namespace = null, source }) => ({
        timestamp: at,
        source,
        $metadata: { service: worker },
        ...(namespace !== null && { $workers: { dispatchNamespace: namespace } }),
      }));
    return answer({ events: { count: events.length, events } });
  }

  async function domainsApi(method: string, id: string | undefined, url: URL, request: Request) {
    const show = ([hostname, service]: readonly [string, string]) => ({
      id: hostname,
      hostname,
      service,
      zone_name: hostname.split(".").slice(-2).join("."),
    });
    if (method === "GET")
      return answer(
        [...domains].filter(([, to]) => to === url.searchParams.get("service")).map(show),
      );
    if (method === "DELETE")
      return domains.delete(id ?? "") ? new Response(null, { status: 204 }) : notFound();
    const { hostname, service } = await Schema.decodeUnknownPromise(Bodies.domain)(
      await request.json(),
    );
    const owner = domains.get(hostname);
    if (owner !== undefined && owner !== service)
      return refuse(409, 100116, `${hostname} is already used by ${owner}.`);
    domains.set(hostname, service);
    return answer(show([hostname, service]));
  }

  async function bucketsApi(
    method: string,
    [name, part, ...rest]: string[],
    url: URL,
    request: Request,
  ) {
    if (name === undefined) {
      const made = await Schema.decodeUnknownPromise(Bodies.named)(await request.json());
      if (buckets.has(made.name)) return refuse(409, 10004, "The bucket already exists.");
      buckets.add(made.name);
      return answer({ name: made.name });
    }
    if (!buckets.has(name)) return refuse(404, 10006, "The specified bucket does not exist.");
    if (part === "jobs") return answer({ id: newId(), status: "COMPLETED" });
    if (part === "objects") {
      const key = `${name}/${decodeURIComponent(rest.join("/"))}`;
      if (rest.length === 0) {
        const prefix = `${name}/${url.searchParams.get("prefix") ?? ""}`;
        const found = [...files.keys()].filter((one) => one.startsWith(prefix));
        return answer(found.map((one) => ({ key: one.slice(name.length + 1) })));
      }
      if (method === "PUT") files.set(key, new Uint8Array(await request.arrayBuffer()));
      if (method === "DELETE") files.delete(key);
      return answer({});
    }
    if (method === "DELETE") buckets.delete(name);
    return answer({ name });
  }

  async function indexesApi(method: string, name: string | undefined, request: Request) {
    const instance = (id: string, mark: string) => ({
      id,
      metadata: { worker_domain: mark },
      public_endpoint_params: {
        enabled: indexes.get(id)?.public ?? false,
        default_domain_enabled: true,
        custom_domains: null,
      },
    });
    if (name === undefined) {
      if (method === "GET") {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page") ?? 1);
        const size = Number(url.searchParams.get("per_page") ?? 10);
        const result = [...indexes]
          .slice((page - 1) * size, page * size)
          .map(([id, { mark }]) => instance(id, mark));
        return Response.json({
          success: true,
          result,
          result_info: { page, per_page: size, count: result.length, total_count: indexes.size },
        });
      }
      const made = await Schema.decodeUnknownPromise(Bodies.index)(await request.json());
      if (indexes.has(made.id)) return refuse(409, 5001, "ai_search_already_exists");
      indexes.set(made.id, {
        mark: made.metadata.worker_domain,
        filters: new Set(made.custom_metadata.map((field) => field.field_name)),
      });
      return answer(made);
    }
    const index = indexes.get(name);
    if (!index)
      return Response.json(
        { success: false, errors: [{ code: 7002, message: "Instance not found" }], result: {} },
        { status: 404 },
      );
    if (method === "DELETE") indexes.delete(name);
    return answer(instance(name, index.mark));
  }

  /** The ID of a zone is its name. */
  function zonesApi(id: string | undefined, url: URL) {
    if (id === undefined) {
      const name = url.searchParams.get("name") ?? "";
      return answer(zones.has(name) ? [{ id: name, name_servers: ["ns.example"] }] : []);
    }
    const sending = zones.get(id);
    return sending
      ? answer([...sending].map((name) => ({ name, enabled: true })))
      : refuse(403, 10000, "Authentication error");
  }

  async function workflowsApi(method: string, name: string, request: Request) {
    if (method === "PUT") {
      const workflow = await Schema.decodeUnknownPromise(Bodies.workflow)(await request.json());
      const worker = workers.get(workflow.script_name);
      const deployed = worker?.deployments[0]?.map(({ version_id }) => version_id) ?? [];
      const hasClass = worker?.versions.some(
        ({ id, bindings }) =>
          deployed.includes(id) && bindings.some((binding) => binding.workflow_name === name),
      );
      if (!hasClass) return refuse(500, 10001, "workflows.api.error.internal_server");
      workflows.set(name, workflow);
    }
    const workflow = workflows.get(name);
    if (!workflow) return refuse(404, 10200, "workflow.not_found");
    if (method === "DELETE") workflows.delete(name);
    return answer({
      id: name,
      name,
      ...workflow,
      instances: {},
      triggered_on: null,
      created_on: "2026-12-10T10:00:00Z",
      modified_on: "2026-12-10T10:00:00Z",
    });
  }

  async function widgetsApi(request: Request, key?: string) {
    if (!key && request.method === "GET") return answer([...widgets.values()]);
    const found = key && widgets.get(key);
    if (key && !found) return notFound();
    if (request.method === "DELETE" && key) widgets.delete(key);
    if (found && (request.method === "GET" || request.method === "DELETE")) return answer(found);
    const input = Schema.decodeUnknownSync(
      Schema.Struct({
        name: Schema.String,
        domains: Schema.Array(Schema.String),
        mode: Schema.String,
        clearance_level: Schema.String,
      }),
    )(await request.json());
    const sitekey = key ?? newId();
    const widget = {
      ...input,
      sitekey,
      secret: "secret-" + sitekey,
      modified_on: "2026-12-10T10:00:00Z",
    };
    widgets.set(sitekey, widget);
    return answer(widget);
  }

  function api(request: Request, url: URL) {
    const path = url.pathname.replace("/client/v4/", "").split("/");
    const isUpload = url.pathname.endsWith("/assets/upload");
    if (!isUpload && request.headers.get("authorization") !== `Bearer ${token}`)
      return refuse(401, 10000, "Authentication error");
    if (path[0] === "zones") return zonesApi(path[1], url);
    if (path[0] !== "accounts" || path[1] !== accountId) return notFound();
    const [, , product, kind, ...rest] = path;
    const { method } = request;
    if (product === undefined)
      return answer({ id: accountId, name: "Mill Street", type: "standard" });
    if (product === "challenges" && kind === "widgets") return widgetsApi(request, rest[0]);
    if (product === "workers") return workersApi(method, [kind ?? "", ...rest], url, request);
    if (product === "ai-search" && !hasSearchAccess)
      return refuse(403, 10000, "Authentication error");
    if (
      product === "ai-search" &&
      kind === "namespaces" &&
      rest[0] === "default" &&
      rest[1] === "instances"
    )
      return indexesApi(method, rest[2], request);
    if (product === "r2") return bucketsApi(method, rest, url, request);
    if (product === "workflows") return workflowsApi(method, kind ?? "", request);
    throw new Error(`The fake account doesn't know ${method} ${url.pathname}.`);
  }

  function liveVersion(name: string) {
    const worker = workers.get(name);
    const id = worker?.deployments[0]?.find(({ percentage }) => percentage === 100)?.version_id;
    return worker?.versions.find((version) => version.id === id);
  }

  /** Some of Cloudflare's servers still know the deployment before, and then ignore an override. */
  function routedVersion(name: string, request: Request) {
    const worker = workers.get(name);
    if (!worker) return undefined;
    const old = worker.unsettled > 0 && worker.unsettled % 2 === 1;
    if (worker.unsettled > 0) worker.unsettled -= 1;
    const shares = worker.deployments[old ? 1 : 0] ?? worker.deployments[0];
    const named = /"(.+)"/u.exec(
      request.headers.get("cloudflare-workers-version-overrides") ?? "",
    )?.[1];
    const share =
      shares?.find(({ version_id }) => version_id === named) ??
      shares?.find(({ percentage }) => percentage === 100);
    return worker.versions.find(({ id }) => id === share?.version_id);
  }

  async function runSite(version: FakeVersion, url: URL) {
    const code = codeOf(version);
    if (version.main_module === "placeholder.js") return new Response("soon", { status: 503 });
    if (code.includes("throw")) return new Response("Error 1101", { status: 500 });
    if (version.files.has(url.pathname)) return new Response(version.files.get(url.pathname));
    const pakshi = bindingOf(version, "PAKSHI");
    const runtime = liveVersion(pakshi?.service ?? "");
    if (!runtime || !isRuntime(runtime)) return new Response("no Runtime", { status: 502 });
    if (pakshi?.props?.door !== "site") return new Response(null, { status: 403 });
    if (url.pathname === "/pakshi/release")
      return Response.json({ release: pakshi?.props?.release ?? null });
    if (url.pathname !== "/") return new Response("Not found", { status: 404 });
    const headers = { "Pakshi-Version": version.id };
    if (code === "broken page")
      return new Response("Something went wrong", { status: 500, headers });
    const page = {
      page: code,
      release: pakshi?.props?.release ?? null,
      secrets: Object.fromEntries(
        version.bindings.flatMap(({ name, type, text }) =>
          type === "secret_text" ? [[name, text ?? ""]] : [],
        ),
      ),
      trusted: bindingOf(runtime, "SITE")?.props?.from === "pakshi",
    };
    return Response.json(page, { headers });
  }

  async function handle(request: Request) {
    const url = new URL(request.url);
    if (url.hostname === "api.cloudflare.com") return api(request, url);
    const name = domains.get(url.hostname) ?? url.hostname.replace(".try.workers.dev", "");
    const version =
      domains.has(url.hostname) || workers.get(name)?.subdomain.enabled
        ? routedVersion(name, request)
        : undefined;
    if (!version) return new Response("There is nothing here yet", { status: 404 });
    // An object takes new code at once here, while some servers still have the Worker from before.
    return isRuntime(version)
      ? fakeRuntime(liveVersion(name) ?? version, databases.get(name), request, files, {
          entrance: version,
        })
      : runSite(version, url);
  }

  let delayedSwitch: { name: string; switched: boolean } | undefined;
  let hasSearchAccess = true;
  let everyTime: (() => void) | null = null;
  let interruption: { readonly path: string; readonly work: () => Promise<void> } | null = null;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    everyTime?.();
    if (interruption && new Request(input, init).url.endsWith(interruption.path)) {
      const { work } = interruption;
      interruption = null;
      await work();
    }
    return handle(new Request(input, init));
  };

  const dyingFetch = (at: number, applied: boolean) => dyingConnection(fetch, at, applied);

  return {
    fetch,
    dyingFetch,
    token,
    workers,
    databases,
    buckets,
    files,
    indexes,
    widgets,
    workflows,
    domains,
    zones,
    logs,
    access,
    liveVersion,
    uploaded,
    delayNextSwitch(name: string) {
      delayedSwitch = { name, switched: false };
    },
    /** Its token has no permission for AI Search. */
    refuseSearch: () => void (hasSearchAccess = false),
    /** What a visitor gets once Cloudflare's servers agree again. */
    async visit(address: string) {
      for (const worker of workers.values()) worker.unsettled = 0;
      return handle(new Request(address));
    },
    /** Does something else right before the next request to a path. */
    before(path: string, work: () => Promise<void>) {
      interruption = { path, work };
    },
    /** Does something at every request, or no longer. */
    meanwhile(work: (() => void) | null) {
      everyTime = work;
    },
  };
}
export type FakeAccount = ReturnType<typeof fakeAccount>;
