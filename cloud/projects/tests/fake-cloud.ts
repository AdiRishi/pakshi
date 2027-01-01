import { createHash } from "node:crypto";

import { isPreviewName, previewExpiry, scriptNames } from "@repo/cloud-edge/names";
import {
  accountId,
  fakeAccount,
  type FakeVersion,
  fakeRuntime,
  namespaceOf,
  newDatabase,
} from "@repo/testing/cloudflare";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { answerBindings, type Bindings, bytesOf } from "./bindings.ts";
import { quickClock } from "./clock.ts";
import { fakeArtifacts } from "./fake-artifacts.ts";
import { installation } from "./installation.ts";

const Metadata = Schema.fromJsonString(
  Schema.Struct({
    main_module: Schema.String,
    compatibility_date: Schema.String,
    compatibility_flags: Schema.Array(Schema.String),
    keep_bindings: Schema.Array(Schema.String),
    tags: Schema.Array(Schema.String),
    bindings: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        text: Schema.optionalKey(Schema.String),
        class_name: Schema.optionalKey(Schema.String),
        json: Schema.optionalKey(
          Schema.Struct({
            id: Schema.String,
            search: Schema.optionalKey(
              Schema.Struct({
                installation: Schema.String,
                projectId: Schema.String,
                previewId: Schema.Null,
              }),
            ),
          }),
        ),
        bucket_name: Schema.optionalKey(Schema.String),
        instance_name: Schema.optionalKey(Schema.String),
        service: Schema.optionalKey(Schema.String),
        entrypoint: Schema.optionalKey(Schema.String),
        props: Schema.optionalKey(
          Schema.Struct({
            project: Schema.optionalKey(Schema.String),
            projectId: Schema.optionalKey(Schema.String),
            name: Schema.optionalKey(Schema.String),
            previewId: Schema.optionalKey(Schema.String),
            index: Schema.optionalKey(Schema.String),
            site: Schema.optionalKey(Schema.String),
            release: Schema.optionalKey(Schema.Int),
            folder: Schema.optionalKey(Schema.String),
            previewOf: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
    assets: Schema.optionalKey(
      Schema.Struct({
        jwt: Schema.String,
        config: Schema.Struct({ run_worker_first: Schema.Boolean }),
      }),
    ),
    migrations: Schema.optionalKey(
      Schema.Struct({
        new_tag: Schema.String,
        old_tag: Schema.optionalKey(Schema.String),
        new_sqlite_classes: Schema.Array(Schema.String),
      }),
    ),
  }),
);
type Metadata = typeof Metadata.Type;
const Secret = Schema.Struct({ name: Schema.String, text: Schema.String });
const Manifest = Schema.Struct({
  manifest: Schema.Record(Schema.String, Schema.Struct({ hash: Schema.String })),
});
const Job = Schema.Struct({ prefix: Schema.String });
const NewHostname = Schema.Struct({ hostname: Schema.String });

/** The keys of `scripts`. */
export const scriptOf = {
  site: (namespace: string, name: string) =>
    `${namespace}/${scriptNames.site(installation.prefix, name)}`,
  runtime: (name: string) =>
    `${installation.runtimes}/${scriptNames.runtime(installation.prefix, name)}`,
};

interface FakeScript extends Omit<Metadata, "migrations"> {
  readonly code: string;
  readonly modules: FakeVersion["modules"];
  /** What Cloudflare calls the state of the script's classes. */
  readonly migrationTag: string | null;
  /** The classes of objects that it has. Each object keeps its data until the script goes. */
  readonly classes: readonly string[];
  /** The hash of each file by its path. */
  readonly files: ReadonlyMap<string, string>;
}

const bindingOf = ({ bindings }: FakeScript, name: string) =>
  bindings.find((binding) => binding.name === name);
const answer = (result: Schema.Json, headers = {}) =>
  Response.json({ success: true, errors: [], result }, { headers });
const refuse = (status: number, code: number, message: string) =>
  Response.json({ success: false, errors: [{ code, message }], result: null }, { status });

/**
 * An account with an installation of Pakshi Cloud, and the edge in front of its projects. The rules
 * are those that a real account showed on 25 and 26 Dec 2026.
 */
export function fakeCloud() {
  const account = fakeAccount();
  const clock = quickClock();
  const artifacts = fakeArtifacts();
  account.buckets.add(installation.builds);
  /** By namespace, a slash and name. */
  const scripts = new Map<string, FakeScript>();
  /**
   * The first script under each version. Some of Cloudflare's servers go on with it for a while when
   * a secret comes later or the same version is uploaded again.
   */
  const behind = new Map<string, FakeScript>();
  const directory = new Map<string, string>();
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  /** What R2 knows of each object beside its bytes. */
  const written = new Map<string, { etag: string; at: number }>();
  let writes = 0;
  const hostnames = new Map<string, { id: string; hostname: string; status: string }>();
  /** The TXT records of the whole internet. */
  const texts = new Map<string, string>();
  /** Cloudflare keeps the files of each script apart. */
  const uploaded = new Set<string>();
  const sessions = new Map<string, { script: string; files: ReadonlyMap<string, string> }>();
  let requestsLeft: number | undefined;
  let deletesAtOnce = true;
  let areRuntimesSilent = false;
  let mayUseArtifacts = true;

  async function putScript(key: string, request: Request) {
    const form = await request.formData();
    const metadata = await Schema.decodePromise(Metadata)(
      await new Response(form.get("metadata")).text(),
    );
    const session = sessions.get(metadata.assets?.jwt ?? "");
    const files = session?.files ?? new Map<string, string>();
    if ([...files.values()].some((hash) => !uploaded.has(`${key} ${hash}`)))
      return refuse(400, 10021, "The files are not complete.");
    const isGone = ({ type, instance_name = "" }: Metadata["bindings"][number]) =>
      type === "ai_search" && !account.indexes.has(instance_name);
    if (metadata.bindings.some(isGone)) return refuse(400, 10021, "It is bound to nothing.");
    const before = scripts.get(key);
    const { migrations, ...settings } = metadata;
    if (migrations && (migrations.old_tag ?? null) !== (before?.migrationTag ?? null))
      return refuse(412, 10079, "The migration starts from another tag than the script has.");
    const classes = [...(before?.classes ?? []), ...(migrations?.new_sqlite_classes ?? [])];
    const isUnknown = ({ type, class_name = "" }: Metadata["bindings"][number]) =>
      type === "durable_object_namespace" && !classes.includes(class_name);
    if (metadata.bindings.some(isUnknown))
      return refuse(400, 10061, "The script has no such class of Durable Objects.");
    const modules = await Promise.all(
      [...form].flatMap(([name, file]) =>
        name === "metadata" || !(file instanceof File)
          ? []
          : [
              file.arrayBuffer().then((bytes) => ({
                name,
                content_type: file.type,
                content_base64: Buffer.from(bytes).toString("base64"),
              })),
            ],
      ),
    );
    const code = await new Response(form.get(metadata.main_module)).text();
    if (code === "foo()")
      return refuse(400, 10021, "Uncaught ReferenceError: foo is not defined\n  at index.js:1:1\n");
    const given = new Set(metadata.bindings.map(({ name }) => name));
    const kept = before?.bindings.filter(
      ({ type, name }) => metadata.keep_bindings.includes(type) && !given.has(name),
    );
    const script: FakeScript = {
      ...settings,
      bindings: [...metadata.bindings, ...(kept ?? [])],
      code,
      modules,
      files,
      migrationTag: migrations?.new_tag ?? before?.migrationTag ?? null,
      classes,
    };
    scripts.set(key, script);
    if (classes.length && !account.databases.has(key)) account.databases.set(key, newDatabase(key));
    const version = `${key} ${bindingOf(script, "VERSION")?.json?.id}`;
    if (!behind.has(version)) behind.set(version, script);
    return answer({});
  }

  const scriptsIn = (namespace: string) =>
    [...scripts].flatMap(([key, { tags }]) => {
      const [space, id = ""] = key.split("/");
      return space === namespace ? [{ id, tags }] : [];
    });

  async function scriptsApi(
    request: Request,
    [namespace = "", name, part, secretName]: readonly string[],
  ) {
    if (name === undefined) return answer(scriptsIn(namespace));
    const key = `${namespace}/${name}`;
    const script = scripts.get(key);
    if (part === "assets-upload-session") {
      const { manifest } = await Schema.decodeUnknownPromise(Manifest)(await request.json());
      const files = new Map(Object.entries(manifest).map(([path, { hash }]) => [path, hash]));
      const jwt = `session-${sessions.size}`;
      sessions.set(jwt, { script: key, files });
      const wanted = [...new Set(files.values())].filter((hash) => !uploaded.has(`${key} ${hash}`));
      return answer({ jwt, buckets: wanted.length ? [wanted] : [] });
    }
    if (request.method === "PUT" && part === undefined) return putScript(key, request);
    if (request.method === "GET" && part === undefined)
      return answer({
        script: script ? { id: name, tags: script.tags, migration_tag: script.migrationTag } : null,
      });
    if (!script) return refuse(404, 10007, "This Worker does not exist on your account.");
    if (part === "bindings")
      return answer(
        script.bindings.map(({ name, type, class_name }) => ({
          name,
          type,
          ...(class_name !== undefined && { class_name, namespace_id: namespaceOf(key) }),
        })),
      );
    if (part === "secrets") {
      const secrets = script.bindings.filter(({ type }) => type === "secret_text");
      if (request.method === "GET") return answer(secrets.map(({ name }) => ({ name })));
      if (request.method === "DELETE") {
        const others = script.bindings.filter((binding) => binding.name !== secretName);
        scripts.set(key, { ...script, bindings: others });
        return answer(null);
      }
      const secret = await Schema.decodeUnknownPromise(Secret)(await request.json());
      const others = script.bindings.filter((binding) => binding.name !== secret.name);
      scripts.set(key, { ...script, bindings: [...others, { type: "secret_text", ...secret }] });
      return answer({});
    }
    scripts.delete(key);
    // Cloudflare deletes the objects of a script with it.
    account.databases.delete(key);
    return answer(null);
  }

  function putObject(key: string, bytes: Uint8Array<ArrayBuffer>) {
    writes += 1;
    objects.set(key, bytes);
    written.set(key, { etag: `"${writes}"`, at: Date.now() + writes });
  }

  /** What the engine has as bindings. The rules are those of `bindings.ts`. */
  const bindings: Bindings = {
    builds: {
      get: async (key) => {
        const found = objects.get(key);
        const { etag = "" } = written.get(key) ?? {};
        return found ? { etag, arrayBuffer: async () => new Uint8Array(found).buffer } : null;
      },
      put: async (key, body, { onlyIf, sha256 } = {}) => {
        const bytes = await bytesOf(body);
        if (sha256 && createHash("sha256").update(bytes).digest("hex") !== sha256)
          throw new Error("The SHA-256 checksum you specified did not match what we received.");
        const { etag } = written.get(key) ?? {};
        if (onlyIf?.etagDoesNotMatch === "*" && objects.has(key)) return null;
        if (onlyIf?.etagMatches !== undefined && onlyIf.etagMatches !== etag) return null;
        putObject(key, bytes);
        return {};
      },
      delete: async (key) => {
        objects.delete(key);
        written.delete(key);
      },
      list: async ({ prefix, delimiter, cursor }) => {
        const all = [...objects.keys()].filter((key) => key.startsWith(prefix)).toSorted();
        if (delimiter !== undefined) {
          const names = all.flatMap((key) => key.slice(prefix.length).split(delimiter, 1));
          const delimitedPrefixes = [...new Set(names)].map((name) => prefix + name + delimiter);
          return { objects: [], delimitedPrefixes, truncated: false };
        }
        const from = Number(cursor ?? 0);
        const page = all.slice(from, from + 1000).map((key) => ({
          key,
          size: objects.get(key)?.byteLength ?? 0,
          uploaded: new Date(written.get(key)?.at ?? 0),
        }));
        const next = from + 1000;
        return {
          objects: page,
          delimitedPrefixes: [],
          ...(next < all.length ? { truncated: true, cursor: String(next) } : { truncated: false }),
        };
      },
    },
    directory: {
      put: async (key, value) => void directory.set(key, value),
      delete: async (key) => void directory.delete(key),
      list: async ({ prefix }) => ({
        keys: [...directory.keys()]
          .filter((name) => name.startsWith(prefix))
          .map((name) => ({ name })),
        list_complete: true,
      }),
    },
  };

  /** The customers' hostnames of the zone. A new one waits until its owner's DNS leads here. */
  async function hostnamesApi(request: Request, id: string | undefined, { searchParams }: URL) {
    // While a certificate is made again, visitors still get the one before.
    const statusOf = (status: string) => ({
      status: status === "renewing" ? "active" : status,
      ssl: { status: status === "renewing" ? "pending_validation" : status },
      verification_errors: [],
    });
    if (request.method === "POST") {
      const { hostname } = await Schema.decodeUnknownPromise(NewHostname)(await request.json());
      const made = { id: `hostname-${hostname}`, hostname, status: "pending" };
      hostnames.set(made.id, made);
      return answer({ ...made, ...statusOf(made.status) });
    }
    if (request.method === "DELETE") {
      hostnames.delete(id ?? "");
      return answer({ id: id ?? "" });
    }
    const wanted = searchParams.get("hostname.exact");
    return answer(
      [...hostnames.values()]
        .filter(({ hostname }) => wanted === null || hostname === wanted)
        .map((found) => ({ ...found, ...statusOf(found.status) })),
    );
  }

  async function api(request: Request, url: URL) {
    if (requestsLeft === 0) return refuse(429, 971, "Please wait and consider throttling.");
    const path = url.pathname.replace(`/client/v4/accounts/${accountId}/`, "");
    if (path === "workers/scripts/try-edge/settings")
      return answer({
        bindings: [
          { name: "TRAFFIC", type: "plain_text", text: "observe" },
          {
            name: "LIVE_BURST",
            type: "ratelimit",
            namespace_id: "930576245",
            simple: { limit: 600, period: 60 },
          },
          {
            name: "PREVIEW_BURST",
            type: "ratelimit",
            namespace_id: "930576246",
            simple: { limit: 120, period: 60 },
          },
          {
            name: "BURST_REPORTS",
            type: "ratelimit",
            namespace_id: "930576247",
            simple: { limit: 1, period: 60 },
          },
        ],
      });
    const namespaced = /^workers\/dispatch\/namespaces\/([^/]+)\/scripts\/?(.*)$/u.exec(path);
    if (namespaced) {
      const [, namespace = "", rest = ""] = namespaced;
      return scriptsApi(request, [namespace, ...rest.split("/").filter(Boolean)]);
    }
    const inArtifacts = `artifacts/namespaces/${installation.prefix}/`;
    if (path.startsWith(inArtifacts))
      return mayUseArtifacts
        ? artifacts.api(request, path.slice(inArtifacts.length))
        : refuse(403, 10000, "Authentication error");
    const hostname = /custom_hostnames\/?(.*)$/u.exec(path);
    if (hostname) return hostnamesApi(request, hostname[1], url);
    if (path === "workers/assets/upload") {
      const session = sessions.get(request.headers.get("authorization")?.slice(7) ?? "");
      if (!session) return refuse(401, 10000, "Authentication error");
      for (const hash of (await request.formData()).keys())
        uploaded.add(`${session.script} ${hash}`);
      return answer({});
    }
    if (path.startsWith(`r2/buckets/${installation.builds}/jobs`)) {
      if (request.method === "GET") return answer({ id: "job", status: "RUNNING" });
      if (!deletesAtOnce) return answer({ id: "job", status: "RUNNING" });
      const { prefix } = await Schema.decodeUnknownPromise(Job)(await request.json());
      for (const key of objects.keys()) if (key.startsWith(prefix)) objects.delete(key);
      return answer({ id: "job", status: "COMPLETED" });
    }
    if (path === "r2/buckets" && request.method === "GET")
      return answer({ buckets: [...account.buckets].map((name) => ({ name })) });
    return account.fetch(request);
  }

  function openSite(script: FakeScript | undefined, path: string) {
    if (!script) return new Response("Nothing here", { status: 404 });
    const pakshi = bindingOf(script, "PAKSHI")?.props;
    if (!pakshi?.project) return new Response("Not online", { status: 503 });
    if (script.code === "throw") return new Response("Error: It can't start.", { status: 500 });
    if (script.files.has(path)) return new Response(script.files.get(path));
    const runtime = scripts.get(scriptOf.runtime(pakshi.project));
    if (!runtime) return new Response("no Runtime", { status: 502 });
    if (path === "/pakshi/release") return Response.json({ release: pakshi.release });
    if (path !== "/") return new Response("Not found", { status: 404 });
    const headers = { "Pakshi-Version": bindingOf(script, "VERSION")?.json?.id ?? "" };
    if (script.code === "broken page")
      return new Response("Something went wrong", { status: 500, headers });
    const secrets = script.bindings.flatMap(({ type, name, text }) =>
      type === "secret_text" ? [[name, text]] : [],
    );
    const trusted = bindingOf(runtime, "SITE")?.entrypoint === "ToSite";
    return Response.json(
      { page: script.code, release: pakshi.release, secrets: Object.fromEntries(secrets), trusted },
      { headers },
    );
  }

  async function askRuntime(name: string, request: Request, url: URL) {
    if (areRuntimesSilent) return new Response("<html>Cloudflare has a problem.", { status: 503 });
    const key = scriptOf.runtime(name);
    const newest = scripts.get(key);
    const script =
      (newest && behind.get(`${key} ${bindingOf(newest, "VERSION")?.json?.id}`)) ?? newest;
    const database = account.databases.get(key);
    if (!script || !database) return new Response("Nothing here", { status: 404 });
    const folder = bindingOf(script, "DEPLOYERS")?.props?.folder;
    const hasKey = (file: string) => objects.has(`${folder}${file}`);
    const version: FakeVersion = {
      ...script,
      id: bindingOf(script, "VERSION")?.json?.id ?? "",
      workerFirst: script.assets?.config.run_worker_first === true,
      annotations: { "workers/tag": "" },
      bindings: script.bindings.map(({ name, type, text, bucket_name }) => ({
        name,
        type,
        ...(text && { text }),
        ...(bucket_name && { bucket_name }),
      })),
    };
    if (url.pathname.startsWith("/studio/")) {
      const file = version.workerFirst ? version.files.get(url.pathname) : undefined;
      return new Response(file, { status: file ? 200 : 404 });
    }
    if (
      url.pathname === "/simulation/emails" &&
      bindingOf(script, "SIMULATED")?.text === "preview"
    ) {
      const check = new Request(new URL("/deploy/status", url), { headers: request.headers });
      const allowed = await fakeRuntime(version, database, check, account.files, { hasKey });
      return allowed.ok ? Response.json([]) : allowed;
    }
    if (url.pathname !== "/deploy/candidate")
      return fakeRuntime(version, database, request, account.files, { hasKey });
    const { ok } = await fakeRuntime(
      version,
      database,
      new Request(new URL("/deploy/status", url), { headers: request.headers }),
      account.files,
      { hasKey },
    );
    if (!ok) return new Response("Not found", { status: 404 });
    const page = openSite(
      scripts.get(scriptOf.site(installation.siteCandidates, name)),
      url.searchParams.get("path") ?? "",
    );
    return Response.json({
      status: page.status,
      version: page.headers.get("Pakshi-Version"),
      text: await page.text(),
    });
  }

  const visit = (name: string, path = "/") => {
    if (isPreviewName(name)) {
      const until = objects.get(previewExpiry(name));
      if (!until || Number(new TextDecoder().decode(until)) <= clock.currentTimeMillisUnsafe())
        return new Response("Nothing here", { status: 404 });
    }
    const namespace = isPreviewName(name) ? installation.previews : installation.sites;
    return openSite(scripts.get(scriptOf.site(namespace, name)), path);
  };

  let interruption: { readonly path: string; readonly work: () => Promise<void> } | null = null;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (interruption && url.pathname.endsWith(interruption.path)) {
      const { work } = interruption;
      interruption = null;
      await work();
    }
    const [name = "", ...domain] = url.hostname.split(".");
    if (domain.join(".") === installation.sitesDomain)
      return name.endsWith("--studio")
        ? askRuntime(name.slice(0, -"--studio".length), request, url)
        : visit(name, url.pathname);
    const fromBindings = await answerBindings(request, bindings);
    if (fromBindings) return fromBindings;
    if (url.hostname === `${accountId}.artifacts.cloudflare.net`)
      return artifacts.git(request, url);
    if (url.hostname === "cloudflare-dns.com") {
      const text = texts.get(url.searchParams.get("name") ?? "");
      return Response.json({
        Status: 0,
        ...(text && { Answer: [{ type: 16, data: `"${text}"` }] }),
      });
    }
    const response = await api(request, url);
    if (requestsLeft) requestsLeft -= 1;
    response.headers.set("Ratelimit", `"default";r=${requestsLeft ?? 1200};t=300`);
    return response;
  };

  return {
    token: account.token,
    widgets: account.widgets,
    fetch,
    clock,
    scripts,
    /** The names under which Cloudflare has the scripts of a namespace, and keeps their logs. */
    namesIn: (namespace: string) => scriptsIn(namespace).map(({ id }) => id),
    directory,
    objects,
    putObject,
    hostnames,
    texts,
    databases: account.databases,
    logs: account.logs,
    access: account.access,
    files: account.files,
    buckets: account.buckets,
    indexes: account.indexes,
    /** The IDs of the projects whose source is there. */
    sources: artifacts.names,
    stop: artifacts.stop,
    /** What a visitor gets. */
    visit,
    /** Lets time pass for whoever waits. */
    wait: (duration: Duration.Input) => Effect.runPromise(clock.adjust(duration)),
    /** Does something else right before the next request to a path. */
    before(path: string, work: () => Promise<void>) {
      interruption = { path, work };
    },
    allowRequests(left: number) {
      requestsLeft = left;
    },
    remainingRequests: () => requestsLeft,
    /** The token has no permission for Artifacts any more. */
    forbidArtifacts: () => void (mayUseArtifacts = false),
    /** No Runtime answers any more. */
    silenceRuntimes: () => void (areRuntimesSilent = true),
    /** Cloudflare deletes the files of a large folder after its answer. */
    deleteSlowly(slowly: boolean) {
      deletesAtOnce = !slowly;
    },
  };
}
export type FakeCloud = ReturnType<typeof fakeCloud>;
