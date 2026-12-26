import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { exportOf, keyOfNamespace, namespaceOf } from "./object-export.ts";
import { fakeRuntime, isRuntime, type FakeDatabase } from "./runtime.ts";

export { namespaceOf } from "./object-export.ts";
export { fakeRuntime, liveRuntimeOf, noteState, runtimeCode } from "./runtime.ts";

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
          release: Schema.optionalKey(Schema.Int),
          from: Schema.optionalKey(Schema.String),
        }),
      ),
      bucket_name: Schema.optionalKey(Schema.String),
      queue_name: Schema.optionalKey(Schema.String),
      index_name: Schema.optionalKey(Schema.String),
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
  worker: Schema.Struct({ name: Schema.String, tags: Schema.Array(Schema.String) }),
  named: Schema.Struct({ name: Schema.String }),
  queue: Schema.Struct({ queue_name: Schema.String }),
  consumer: Schema.Struct({
    script_name: Schema.String,
    dead_letter_queue: Schema.optionalKey(Schema.String),
  }),
  deployment: Schema.Struct({
    versions: Schema.Array(Schema.Struct({ version_id: Schema.String, percentage: Schema.Int })),
  }),
  manifest: Schema.Struct({
    manifest: Schema.Record(
      Schema.String,
      Schema.Struct({ hash: Schema.String, size: Schema.Int }),
    ),
  }),
  index: Schema.Struct({ name: Schema.String, description: Schema.String }),
  filter: Schema.Struct({ propertyName: Schema.String }),
  crons: Schema.Array(Schema.Struct({ cron: Schema.String })),
  workflow: Schema.Struct({ script_name: Schema.String }),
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

interface FakeWorker {
  readonly name: string;
  readonly tags: readonly string[];
  readonly versions: FakeVersion[];
  /** Newest first. */
  readonly deployments: Shares[];
  /** How many requests can still meet the deployment before the newest. */
  unsettled: number;
  cron: readonly string[];
}

interface FakeLog {
  readonly at: number;
  readonly worker: string;
  readonly source: Schema.Json;
  /** Whether it is a part of a trace and no line of a log. */
  readonly isSpan?: true;
}

const token = "a-token-for-tests";
export const accountId = "0123456789abcdef0123456789abcdef";

const textOf = ({ content_base64 }: FakeVersion["modules"][number]) =>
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

/**
 * A Cloudflare account in memory, with its API and its Workers behind one `fetch`. The rules are
 * those that a real account showed on 25 Dec 2026.
 */
/** The empty database that Cloudflare makes with the class of a site's object. */
export const newDatabase = (name: string): FakeDatabase => ({
  name,
  sql: new DatabaseSync(":memory:"),
  past: [],
  releases: [],
  live: null,
  liveRuntime: null,
  key: randomUUID(),
  preparedBy: null,
});

export function fakeAccount() {
  const workers = new Map<string, FakeWorker>();
  /** The database of each site's object, by the name of the Runtime Worker that has its class. */
  const databases = new Map<string, FakeDatabase>();
  const buckets = new Set<string>();
  /** The files of all buckets, by the name of the bucket, a slash and the key. */
  const files = new Map<string, Uint8Array>();
  const queues = new Map<string, { name: string; consumer?: string; deadQueue?: string }>();
  const indexes = new Map<string, { mark: string; filters: Set<string> }>();
  /** The Worker that has the class of each one. */
  const workflows = new Map<string, string>();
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
      if (binding.type === "vectorize" && !indexes.has(binding.index_name ?? ""))
        return refuse(400, 10159, "No such index.");
      if (
        binding.type === "queue" &&
        ![...queues.values()].some(({ name }) => name === binding.queue_name)
      )
        return refuse(400, 11000, "No such queue.");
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
    bindings: version.bindings.map(({ name, type, text, class_name, index_name }) => ({
      name,
      type,
      ...(text !== undefined && type !== "secret_text" && { text }),
      ...(class_name !== undefined && { class_name }),
      ...(type === "durable_object_namespace" && { namespace_id: namespaceOfVersion(version) }),
      ...(index_name !== undefined && { index_name }),
    })),
    ...(withCode && { modules: version.modules }),
  });

  const showWorker = ({ name, tags }: FakeWorker): Schema.Json => ({
    name,
    tags,
    subdomain: { url: `https://${name}.try.workers.dev` },
    references: {
      queues: [...queues.values()].flatMap((queue) =>
        queue.consumer === name ? [{ queue_name: queue.name }] : [],
      ),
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
      const worker = { ...made, versions: [], deployments: [], unsettled: 0, cron: [] };
      workers.set(made.name, worker);
      return answer(showWorker(worker));
    }
    const worker = workers.get(name);
    if (!worker) return notFound();
    if (part === undefined) {
      if (method === "GET") return answer(showWorker(worker));
      if ([...queues.values()].some(({ consumer }) => consumer === name))
        return refuse(403, 10064, "Cannot delete this Worker as it is a consumer for a Queue.");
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
        if (method === "GET")
          return answer({ deployments: worker.deployments.map((versions) => ({ versions })) });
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
        worker.deployments.unshift(versions);
        worker.unsettled = 5;
        return answer({});
      }
      case "schedules": {
        if (method === "PUT") worker.cron = (await body(Bodies.crons)).map(({ cron }) => cron);
        return answer({ schedules: worker.cron.map((cron) => ({ cron })) });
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
    const valueOf = ({ worker, source }: FakeLog, key: string) =>
      key === "$metadata.service"
        ? worker
        : Schema.is(Schema.JsonObject)(source)
          ? source[key.replace("$metadata.", "")]
          : undefined;
    const { datasets = ["cloudflare-workers", "otel"] } = parameters;
    const events = logs
      .filter(({ isSpan }) => datasets.includes(isSpan ? "otel" : "cloudflare-workers"))
      .filter(({ at }) => at >= timeframe.from && at <= timeframe.to)
      .filter((log) =>
        parameters.filters.every(({ key, value }) =>
          value.split(",").some((one) => one === valueOf(log, key)),
        ),
      )
      .map(({ at, worker, source }) => ({
        timestamp: at,
        source,
        $metadata: { service: worker },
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

  async function indexesApi(method: string, [name, , part]: string[], request: Request) {
    if (name === undefined) {
      if (method === "GET")
        return answer(
          [...indexes].map(([known, { mark }]) => ({ name: known, description: mark })),
        );
      const made = await Schema.decodeUnknownPromise(Bodies.index)(await request.json());
      if (indexes.has(made.name)) return refuse(409, 3002, "vectorize.index.duplicate_name");
      indexes.set(made.name, { mark: made.description, filters: new Set() });
      return answer({ name: made.name });
    }
    const index = indexes.get(name);
    if (!index) return refuse(404, 3000, "vectorize.index.not_found");
    if (method === "DELETE") indexes.delete(name);
    if (method === "GET" && part === undefined) return answer({ name, description: index.mark });
    if (part === "list")
      return answer({
        metadataIndexes: [...index.filters].map((propertyName) => ({ propertyName })),
      });
    if (part === "create") {
      const { propertyName } = await Schema.decodeUnknownPromise(Bodies.filter)(
        await request.json(),
      );
      if (index.filters.has(propertyName)) return refuse(400, 40004, "It already exists.");
      index.filters.add(propertyName);
    }
    return answer({});
  }

  async function queuesApi(method: string, [id, part]: string[], url: URL, request: Request) {
    if (id === undefined) {
      const show = ([queue_id, { name, consumer }]: [
        string,
        { name: string; consumer?: string },
      ]) => ({
        queue_id,
        queue_name: name,
        consumers: consumer === undefined ? [] : [{ consumer_id: queue_id, script: consumer }],
      });
      if (method === "GET") {
        const names = url.searchParams.getAll("name");
        return answer([...queues].filter(([, { name }]) => names.includes(name)).map(show));
      }
      const made = await Schema.decodeUnknownPromise(Bodies.queue)(await request.json());
      if ([...queues.values()].some(({ name }) => name === made.queue_name))
        return refuse(409, 11009, "Queue name is already taken.");
      const queue = { name: made.queue_name };
      const queueId = newId();
      queues.set(queueId, queue);
      return answer(show([queueId, queue]));
    }
    const queue = queues.get(id);
    if (!queue) return refuse(404, 11000, "Queue not found.");
    if (part === "consumers") {
      if (method === "DELETE") {
        queues.set(id, { name: queue.name });
        return answer(null);
      }
      if (queue.consumer !== undefined) return refuse(400, 11004, "It already has a consumer.");
      const made = await Schema.decodeUnknownPromise(Bodies.consumer)(await request.json());
      const live = liveVersion(made.script_name);
      if (!live || !codeOf(live).includes("queue("))
        return refuse(400, 11001, "Queue handler is missing.");
      queue.consumer = made.script_name;
      if (made.dead_letter_queue !== undefined) queue.deadQueue = made.dead_letter_queue;
      return answer({});
    }
    const isBound = [...workers.values()].some(({ versions }) =>
      versions.some(({ bindings }) => bindings.some((b) => b.queue_name === queue.name)),
    );
    if (isBound || [...queues.values()].some(({ deadQueue }) => deadQueue === queue.name))
      return refuse(400, 11005, "Cannot delete a queue that is still referenced.");
    queues.delete(id);
    return answer(null);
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
      const { script_name } = await Schema.decodeUnknownPromise(Bodies.workflow)(
        await request.json(),
      );
      const worker = workers.get(script_name);
      const deployed = worker?.deployments[0]?.map(({ version_id }) => version_id) ?? [];
      const hasClass = worker?.versions.some(
        ({ id, bindings }) =>
          deployed.includes(id) && bindings.some((binding) => binding.workflow_name === name),
      );
      if (!hasClass) return refuse(500, 10001, "workflows.api.error.internal_server");
      workflows.set(name, script_name);
    }
    if (!workflows.has(name)) return refuse(404, 10200, "workflow.not_found");
    if (method === "DELETE") workflows.delete(name);
    return answer({ name });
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
    if (product === "workers") return workersApi(method, [kind ?? "", ...rest], url, request);
    if (product === "vectorize" && !hasVectorize) return refuse(403, 10000, "Authentication error");
    if (product === "vectorize") return indexesApi(method, rest.slice(1), request);
    if (product === "r2") return bucketsApi(method, rest, url, request);
    if (product === "workflows") return workflowsApi(method, kind ?? "", request);
    if (product === "queues")
      return queuesApi(method, kind === undefined ? [] : [kind, ...rest], url, request);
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
    const version = routedVersion(name, request);
    if (!version) return new Response("There is nothing here yet", { status: 404 });
    // An object takes new code at once here, while some servers still have the Worker from before.
    return isRuntime(version)
      ? fakeRuntime(liveVersion(name) ?? version, databases.get(name), request, files, {
          entrance: version,
        })
      : runSite(version, url);
  }

  let hasVectorize = true;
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
    queues,
    indexes,
    workflows,
    domains,
    zones,
    logs,
    access,
    liveVersion,
    uploaded,
    /** Its token has no permission for Vectorize. */
    refuseVectorize: () => void (hasVectorize = false),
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
