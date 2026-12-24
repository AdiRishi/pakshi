import "./offline.ts";
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";

import { releaseId, RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";

import { target } from "./builds.ts";

const id = () => randomUUID().replaceAll("-", "");
const Named = Schema.Struct({ name: Schema.String });
const Binding = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.String,
    type: Schema.String,
    text: Schema.optionalKey(Schema.String),
    service: Schema.optionalKey(Schema.String),
    version_id: Schema.optionalKey(Schema.String),
    database_id: Schema.optionalKey(Schema.String),
    json: Schema.optionalKey(Schema.Json),
    props: Schema.optionalKey(
      Schema.StructWithRest(Schema.Struct({ runtime: Schema.optionalKey(Schema.String) }), [
        Schema.Record(Schema.String, Schema.Json),
      ]),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
const Metadata = Schema.StructWithRest(
  Schema.Struct({
    bindings: Schema.optionalKey(Schema.Array(Binding)),
    tags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
const Split = Schema.Array(Schema.Struct({ version_id: Schema.String, percentage: Schema.Finite }));
const Statement = Schema.Struct({
  sql: Schema.String,
  params: Schema.optionalKey(
    Schema.Array(Schema.Union([Schema.String, Schema.Finite, Schema.Null])),
  ),
});
const Transition = Schema.Struct({
  version: Schema.String,
  revision: Schema.String,
  deployment: Schema.Int,
});
const isVersion = Schema.is(Schema.Struct({ id: Schema.String }));
const readConfig = Schema.decodeUnknownSync(Schema.fromJsonString(RuntimeConfig));

type Body = RequestInit["body"];
interface Script {
  readonly id: string;
  readonly links: readonly { readonly service: string; readonly id: string | undefined }[];
  readonly versions: Map<string, typeof Metadata.Type>;
  split: typeof Split.Type;
}
interface Domain {
  readonly id: string;
  readonly hostname: string;
  readonly service: string;
}

/** Cloudflare refuses a variable of more than 5.1 kB. */
const fits = ({ bindings = [] }: typeof Metadata.Type) =>
  bindings.every(({ text, json }) => Buffer.byteLength(text ?? JSON.stringify(json) ?? "") <= 5120);

/** Cloudflare gives the keys of a JSON variable in its own order. */
function sorted(value: Schema.Json): Schema.Json {
  if (Array.isArray(value)) return value.map(sorted);
  if (!(value instanceof Object)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, sorted(item)]),
  );
}

const success = (result: Schema.Json) =>
  Response.json({ success: true, errors: [], messages: [], result });
const page = (result: readonly Schema.Json[]) =>
  Response.json({
    success: true,
    errors: [],
    messages: [],
    result,
    result_info: {
      page: 1,
      per_page: 100,
      count: result.length,
      total_count: result.length,
      total_pages: 1,
    },
  });
const failure = (status: number, code: number, message = "Refused by the test.") =>
  Response.json(
    { success: false, errors: [{ code, message }], messages: [], result: null },
    { status },
  );

/**
 * The part of Cloudflare's API that a deployment uses, in memory. Alchemy's real providers run
 * against it, so it shows what a deployment does to an account. It runs no site code: a Worker
 * here only answers the questions that the publisher asks.
 */
export function cloudflareAccount(context: TestContext) {
  const directory = mkdtempDisposableSync(join(tmpdir(), "account-"));
  const original = process.cwd();
  process.chdir(directory.path);
  context.after(() => {
    process.chdir(original);
    directory.remove();
  });
  const databases = new Map<string, { readonly name: string; readonly db: DatabaseSync }>();
  const buckets = new Map<string, Map<string, Uint8Array<ArrayBuffer>>>();
  const queues = new Map<string, { readonly name: string; consumers: Schema.JsonObject[] }>();
  const scripts = new Map<string, Script>();
  const domains: Domain[] = [];
  const workflows = new Map<string, Schema.JsonObject>();
  const zone = {
    id: "c".repeat(32),
    name: "walks.example",
    status: "active",
    type: "full",
    account: { id: target.accountId, name: "Walks" },
  };
  /** Answers a request before the account does. */
  let intercept: (request: Request, path: string) => Response | undefined = () => undefined;
  let loses: (path: string, method: string) => boolean = () => false;
  let lostStatus = 500;

  function createDatabase(name: string) {
    const uuid = randomUUID();
    databases.set(uuid, { name, db: new DatabaseSync(":memory:") });
    return uuid;
  }

  async function serveDatabases(request: Request, path: string, search: URLSearchParams) {
    const [, uuid, action] = path.split("/");
    if (!uuid) {
      const all = [...databases].map(([key, { name }]) => ({ uuid: key, name }));
      if (request.method === "GET")
        return page(all.filter(({ name }) => name.includes(search.get("name") ?? "")));
      const { name } = Schema.decodeUnknownSync(Named)(await request.json());
      if (all.some((database) => database.name === name)) return failure(400, 7502);
      return success({ uuid: createDatabase(name), name });
    }
    const found = databases.get(uuid);
    // Cloudflare answers a query to a deleted database with a server error.
    if (!found) return path.endsWith("/query") ? failure(500, 7500) : failure(404, 7404);
    if (request.method === "DELETE") {
      databases.delete(uuid);
      return success(null);
    }
    if (action !== "query") return success({ uuid, name: found.name });
    const { sql, params = [] } = Schema.decodeUnknownSync(Statement)(await request.json());
    if (!params.length && !/^\s*(?:SELECT|DELETE|INSERT)/u.test(sql)) {
      found.db.exec(sql);
      return success([{ success: true, results: [], meta: {} }]);
    }
    const rows = found.db.prepare(sql).all(...params);
    const results = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
      rows.map((row) => ({ ...row })),
    );
    return success([{ success: true, results, meta: {} }]);
  }

  async function serveBuckets(request: Request, path: string, search: URLSearchParams) {
    const [, name, part, ...key] = path.split("/");
    const details = (bucket: string) => ({
      name: bucket,
      location: "weur",
      storage_class: "Standard",
      jurisdiction: "default",
    });
    if (!name) {
      if (request.method === "GET") return success({ buckets: [...buckets.keys()].map(details) });
      const created = Schema.decodeUnknownSync(Named)(await request.json());
      buckets.set(created.name, new Map());
      return success(details(created.name));
    }
    const objects = buckets.get(name);
    if (!objects) return failure(404, 10006);
    if (!part) {
      if (request.method === "DELETE") buckets.delete(name);
      return success(details(name));
    }
    if (part === "domains")
      return success(
        key[0] === "managed" ? { bucketId: id(), domain: "a", enabled: false } : { domains: [] },
      );
    if (part !== "objects") return success({ rules: [] });
    const object = key.join("/");
    if (!object) {
      if (request.method === "DELETE")
        for (const entry of Schema.decodeUnknownSync(Schema.Array(Schema.String))(
          await request.json(),
        ))
          objects.delete(entry);
      const listed = [...objects.keys()].filter((entry) =>
        entry.startsWith(search.get("prefix") ?? ""),
      );
      return page(listed.map((entry) => ({ key: entry })));
    }
    if (request.method === "PUT") {
      objects.set(object, new Uint8Array(await request.arrayBuffer()));
      return success({ key: object });
    }
    const body = objects.get(object);
    return body ? new Response(body) : failure(404, 10007);
  }

  async function serveQueues(request: Request, path: string) {
    const [, queueId, , consumerId] = path.split("/");
    const describe = ([key, { name, consumers }]: [
      string,
      { name: string; consumers: Schema.JsonObject[] },
    ]) => ({
      queue_id: key,
      queue_name: name,
      settings: {},
      producers: [],
      consumers,
    });
    if (!queueId) {
      if (request.method === "GET") return page([...queues].map(describe));
      const { queue_name: name } = Schema.decodeUnknownSync(
        Schema.Struct({ queue_name: Schema.String }),
      )(await request.json());
      const created = id();
      queues.set(created, { name, consumers: [] });
      return success(describe([created, { name, consumers: [] }]));
    }
    const queue = queues.get(queueId);
    if (!queue) return failure(404, 11000);
    if (!path.includes("/consumers")) {
      if (request.method === "DELETE") queues.delete(queueId);
      return success(describe([queueId, queue]));
    }
    if (request.method === "GET") {
      const consumer = queue.consumers.find((entry) => entry.consumer_id === consumerId);
      if (consumerId) return consumer ? success(consumer) : failure(404, 11006);
      return page(queue.consumers);
    }
    queue.consumers = queue.consumers.filter((consumer) => consumer.consumer_id !== consumerId);
    if (request.method === "DELETE") return success({});
    const input = Schema.decodeUnknownSync(
      Schema.StructWithRest(Schema.Struct({ script_name: Schema.String }), [Schema.JsonObject]),
    )(await request.json());
    if (!scripts.has(input.script_name)) return failure(404, 10007);
    const consumer = {
      ...input,
      script: input.script_name,
      consumer_id: consumerId ?? id(),
      queue_id: queueId,
    };
    queue.consumers.push(consumer);
    return success(consumer);
  }

  async function readUpload(body: Body) {
    const part = body instanceof FormData ? body.get("metadata") : null;
    const text = part instanceof Blob ? await part.text() : part;
    const metadata = Schema.decodeUnknownSync(Schema.fromJsonString(Metadata))(text);
    const bindings = metadata.bindings?.map((binding) =>
      binding.json === undefined ? binding : { ...binding, json: sorted(binding.json) },
    );
    return { ...metadata, ...(bindings && { bindings }) };
  }
  type Binding = typeof Binding.Type;
  /** Copies what an upload inherits. Cloudflare drops a name that the newest version does not have. */
  function inherit(script: Script | undefined, metadata: typeof Metadata.Type, strict = false) {
    const bindings: Binding[] = [];
    for (const binding of metadata.bindings ?? []) {
      if (binding.type !== "inherit") bindings.push(binding);
      else {
        const from = strict ? binding.version_id : [...(script?.versions.keys() ?? [])].at(-1);
        const source = script?.versions.get(from ?? "")?.bindings ?? [];
        const found = source.find(({ name }) => name === binding.name);
        if (found) bindings.push(found);
        else if (strict) return undefined;
      }
    }
    return { ...metadata, bindings };
  }
  const live = ({ split }: Script) =>
    split.toSorted((a, b) => b.percentage - a.percentage)[0]?.version_id ?? "";
  const metadataOf = (script: Script, version = live(script)) => script.versions.get(version);
  /** Which Worker each service binding reached when this one was uploaded. */
  const link = ({ bindings = [] }: typeof Metadata.Type) =>
    bindings.flatMap(({ type, service }) =>
      type === "service" && service ? [{ service, id: scripts.get(service)?.id }] : [],
    );

  async function serveScripts(
    request: Request,
    path: string,
    _search: URLSearchParams,
    body: Body,
  ) {
    const [, name, part] = path.split("/");
    if (!name)
      return page(
        [...scripts].map(([key, script]) => ({
          id: key,
          tag: script.id,
          tags: metadataOf(script)?.tags ?? [],
        })),
      );
    const script = scripts.get(name);
    if (!part && request.method === "PUT") {
      const version = randomUUID();
      const versions = script?.versions ?? new Map<string, typeof Metadata.Type>();
      const metadata = inherit(script, await readUpload(body)) ?? {};
      if (!fits(metadata)) return failure(400, 10_000);
      versions.set(version, metadata);
      const next = {
        links: link(metadata),
        id: script?.id ?? id(),
        versions,
        split: [{ version_id: version, percentage: 100 }],
      };
      scripts.set(name, next);
      return success({
        id: name,
        tag: next.id,
        deployment_id: id(),
        startup_time_ms: 1,
        handlers: ["fetch"],
      });
    }
    if (part === "assets-upload-session") return success({ jwt: "complete", buckets: [] });
    if (!script) return failure(404, 10007);
    switch (part) {
      case undefined:
        scripts.delete(name);
        for (const domain of domains.filter(({ service }) => service === name))
          domains.splice(domains.indexOf(domain), 1);
        return success({});
      case "settings": {
        const { bindings = [], tags = [] } = metadataOf(script) ?? {};
        return success({ bindings, tags, logpush: false, compatibility_date: "2026-12-01" });
      }
      case "subdomain":
        return success(
          request.method === "POST"
            ? Schema.decodeUnknownSync(Schema.Json)(await request.json())
            : { enabled: false, previews_enabled: false },
        );
      case "versions": {
        if (request.method === "GET") {
          const { bindings = [] } = script.versions.get(path.split("/")[3] ?? "") ?? {};
          return success({
            resources: { bindings: bindings.map(({ name, type }) => ({ name, type })) },
          });
        }
        const version = randomUUID();
        const metadata = inherit(script, await readUpload(body)) ?? {};
        if (!fits(metadata)) return failure(400, 10_000);
        script.versions.set(version, metadata);
        return success({ id: version, number: script.versions.size });
      }
      case "deployments":
        if (request.method === "POST") {
          const { versions } = Schema.decodeUnknownSync(Schema.Struct({ versions: Split }))(
            await request.json(),
          );
          script.split = versions;
        }
        return success({
          id: randomUUID(),
          deployments: [
            {
              id: randomUUID(),
              source: "api",
              strategy: "percentage",
              created_on: "2026-12-24T00:00:00Z",
              versions: script.split,
            },
          ],
        });
      case "schedules":
        return success({ schedules: [] });
      default:
        return success({});
    }
  }

  /** The one endpoint that can inherit from a version that is not the newest. */
  async function serveVersions(request: Request, path: string) {
    const script = scripts.get(path.split("/")[1] ?? "");
    if (!script) return failure(404, 10007);
    const metadata = Schema.decodeUnknownSync(Metadata)(await request.json());
    const version = randomUUID();
    const resolved = inherit(script, metadata, true);
    if (!resolved) return failure(400, 10057);
    script.versions.set(version, resolved);
    return success({ id: version, number: script.versions.size });
  }

  /** Customers' Workers on Cloud. Cloudflare keeps no versions of them, so each upload is live. */
  async function serveNamespaces(
    request: Request,
    path: string,
    search: URLSearchParams,
    body: Body,
  ) {
    const [, , , name = "", part] = path.split("/");
    const [tag] = search.get("tags")?.split(":") ?? [];
    if (!name)
      return page(
        [...scripts].flatMap(([id, found]) =>
          tag !== undefined && metadataOf(found)?.tags?.includes(tag) ? [{ id }] : [],
        ),
      );
    const script = scripts.get(name);
    if (!part && request.method === "GET")
      return script ? success({ script: { id: name, tag: script.id } }) : failure(404, 10007);
    return serveScripts(request, path.replace(/^\/[^/]+\/scripts/u, ""), search, body);
  }

  async function serveWorkflows(request: Request, path: string) {
    const name = path.slice(1);
    if (request.method === "PUT") {
      const input = Schema.decodeUnknownSync(Schema.JsonObject)(await request.json());
      workflows.set(name, {
        ...input,
        id: id(),
        name,
        version_id: randomUUID(),
        created_on: "2026-12-24T00:00:00Z",
        modified_on: "2026-12-24T00:00:00Z",
        triggered_on: null,
        is_deleted: 0,
        terminator_running: 0,
      });
    }
    const workflow = workflows.get(name);
    return workflow ? success(workflow) : failure(404, 10200);
  }

  async function serveDomains(request: Request, path: string, search: URLSearchParams) {
    const [, domainId] = path.split("/");
    if (domainId) {
      const found = domains.findIndex((domain) => domain.id === domainId);
      if (found >= 0) domains.splice(found, 1);
      return success({});
    }
    if (request.method === "PUT") {
      const input = Schema.decodeUnknownSync(
        Schema.Struct({ hostname: Schema.String, service: Schema.String }),
      )(await request.json());
      const domain = { id: id(), hostname: input.hostname, service: input.service };
      domains.push(domain);
      return success({ ...domain });
    }
    const [service, hostname] = [search.get("service"), search.get("hostname")];
    return page(
      domains
        .filter((domain) => !service || domain.service === service)
        .filter((domain) => !hostname || domain.hostname === hostname)
        .map((domain) => ({ ...domain, zone_id: zone.id, zone_name: zone.name })),
    );
  }

  async function serve(request: Request, body: Body) {
    const { pathname, searchParams } = new URL(request.url);
    const path = decodeURIComponent(pathname)
      .replace("/client/v4", "")
      .replace("/accounts/" + target.accountId, "");
    const answer = intercept(request, path);
    if (answer) return answer;
    const areas = [
      ["/d1/database", serveDatabases],
      ["/r2/buckets", serveBuckets],
      ["/queues", serveQueues],
      ["/workers/dispatch/namespaces", serveNamespaces],
      ["/workers/scripts", serveScripts],
      ["/workers/workers", serveVersions],
      ["/workers/domains", serveDomains],
      ["/workflows", serveWorkflows],
    ] as const;
    for (const [prefix, area] of areas)
      if (path.startsWith(prefix)) {
        const result = await area(request, path.slice(prefix.length), searchParams, body);
        return loses(path, request.method) ? failure(lostStatus, 7500) : result;
      }
    if (path === "/workers/subdomain") return success({ subdomain: "team" });
    if (path === "/zones") {
      const name = searchParams.get("name");
      return page(!name || name === zone.name ? [zone] : []);
    }
    if (/^\/zones\/[^/]+$/u.test(path)) return success(zone);
    if (path.startsWith("/zones/")) return page([]);
    throw new Error(`The test account has no ${request.method} ${path}.`);
  }

  /** What a Runtime says about itself. Cloud gives it a name of its own in place of a version. */
  function identify(script: Script, version = live(script)) {
    const { bindings = [] } = metadataOf(script, version) ?? {};
    const environment = bindings.find(({ name }) => name === "RUN_ID")?.text;
    const own = bindings.find(({ name }) => name === "PAKSHI_VERSION")?.json;
    return `${environment}:${isVersion(own) ? own.id : version}`;
  }

  /** Answers as the Runtime and the site do, from the bindings of the version it reaches. */
  async function visit(name: string, request: Request) {
    const script = scripts.get(name);
    if (!script) return new Response("No Worker", { status: 404 });
    const { pathname } = new URL(request.url);
    const wanted = /="([^"]+)"/u.exec(
      request.headers.get("Cloudflare-Workers-Version-Overrides") ?? "",
    )?.[1];
    const deployed = script.split.some(({ version_id: version }) => version === wanted);
    const version = wanted && deployed ? wanted : live(script);
    const bindings = metadataOf(script, version)?.bindings ?? [];
    const bound = (binding: string) => bindings.find((entry) => entry.name === binding);
    const environment = bound("RUN_ID")?.text;
    if (!environment) {
      const [, asset] = /^\/assets\/(.+)-Xb6x2vDt\.js$/u.exec(pathname) ?? [];
      const build = bound("PAKSHI_BUILD_ID")?.text;
      const { props, service } = bound("PAKSHI") ?? {};
      // Cloud's gateway passes calls on to the Runtime that its binding names.
      const runtime = scripts.get(props?.runtime ?? service ?? "");
      const reached = runtime && identify(runtime);
      if (!build || !reached) return new Response(null, { status: 503 });
      if (asset) return new Response(`console.log("${asset}")`);
      return new Response(pathname === "/api/ready" ? `${build}:${reached}` : "page");
    }
    const identity = identify(script, version);
    if (identity !== `${environment}:${request.headers.get("X-Pakshi-Version")}`)
      return new Response("Waiting for the requested Runtime version.", { status: 409 });
    if (pathname === "/initialize") {
      databases
        .get(bound("DB")?.database_id ?? "")
        ?.db.exec(
          "CREATE TABLE IF NOT EXISTS runtime_addresses (origin TEXT PRIMARY KEY, main INTEGER NOT NULL) STRICT",
        );
      return new Response(identity);
    }
    const body = await request.text();
    if (pathname === "/schema/prepare")
      return new Response((await releaseId(readConfig(body))).id, {
        headers: { "X-Pakshi-Unread": "[]" },
      });
    if (pathname.startsWith("/schema/"))
      return new Response(
        Schema.decodeUnknownSync(Schema.fromJsonString(Transition))(body).revision,
      );
    if (pathname === "/workflow-catalogue/activate")
      return new Response(
        String(
          Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Struct({ deployment: Schema.Int })),
          )(body).deployment,
        ),
      );
    throw new Error(`The test Runtime has no ${pathname}.`);
  }

  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const request = new Request(input, init?.body ? { ...init, duplex: "half" } : init);
    const { hostname } = new URL(request.url);
    if (hostname === "api.cloudflare.com") return serve(request, init?.body);
    const [, worker] = /^([^.]+)\.team\.workers\.dev$/u.exec(hostname) ?? [];
    if (worker) return intercept(request, hostname) ?? visit(worker, request);
    const domain = domains.find((entry) => entry.hostname === hostname);
    return domain ? visit(domain.service, request) : send(input, init);
  }) satisfies typeof fetch);

  return {
    /** Sends a request to a Worker by its name. */
    visit,
    databases,
    buckets,
    queues,
    scripts,
    domains,
    createDatabase,
    /** The bindings that visitors and staff reach now. */
    liveVersion(name: string) {
      const script = scripts.get(name);
      return script && live(script);
    },
    /** The value that the live version of a Worker has for one of its text bindings. */
    liveBinding(name: string, binding: string) {
      const script = scripts.get(name);
      const { bindings } = (script && metadataOf(script)) ?? {};
      return bindings?.find((entry) => entry.name === binding)?.text;
    },
    attach: (hostname: string, service: string) => domains.push({ id: id(), hostname, service }),
    /** Workers with a binding to a Worker that was deleted, which does not come back by itself. */
    deadLinks: () =>
      [...scripts].flatMap(([name, { links }]) =>
        links.some(({ service, id }) => scripts.get(service)?.id !== id) ? [name] : [],
      ),
    /** Every resource by name. */
    names: () => [
      ...[...databases.values()].map(({ name }) => name),
      ...buckets.keys(),
      ...[...queues.values()].map(({ name }) => name),
      ...scripts.keys(),
    ],
    /** Does what matching requests ask, but answers with an error. */
    loseAnswers(match: typeof loses, status = 500) {
      loses = match;
      lostStatus = status;
    },
    /** Answers matching requests until the returned function runs. */
    interrupt(answer: typeof intercept) {
      intercept = answer;
      return () => {
        intercept = () => undefined;
      };
    },
  };
}
