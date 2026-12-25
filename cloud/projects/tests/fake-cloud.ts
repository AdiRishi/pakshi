import { accountId, fakeAccount, type FakeVersion, fakeRuntime } from "@repo/deploy/testing";
import * as Schema from "effect/Schema";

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
        id: Schema.optionalKey(Schema.String),
        json: Schema.optionalKey(Schema.Struct({ id: Schema.String })),
        bucket_name: Schema.optionalKey(Schema.String),
        index_name: Schema.optionalKey(Schema.String),
        entrypoint: Schema.optionalKey(Schema.String),
        props: Schema.optionalKey(
          Schema.Struct({ project: Schema.String, release: Schema.optionalKey(Schema.Int) }),
        ),
      }),
    ),
    assets: Schema.optionalKey(
      Schema.Struct({
        jwt: Schema.String,
        config: Schema.Struct({ run_worker_first: Schema.Boolean }),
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

interface FakeScript extends Metadata {
  readonly code: string;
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
 * are those that a real account showed on 25 Dec 2026.
 */
export function fakeCloud() {
  const account = fakeAccount();
  account.buckets.add(installation.builds);
  /** By namespace, a slash and name. */
  const scripts = new Map<string, FakeScript>();
  /**
   * The first script under each version. Some of Cloudflare's servers go on with it for a while when
   * a secret comes later or the same version is uploaded again.
   */
  const behind = new Map<string, FakeScript>();
  const directory = new Set<string>();
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  /** Cloudflare keeps the files of each script apart. */
  const uploaded = new Set<string>();
  const sessions = new Map<string, { script: string; files: ReadonlyMap<string, string> }>();
  let requestsLeft = 1200;

  async function putScript(key: string, request: Request) {
    const form = await request.formData();
    const metadata = await Schema.decodePromise(Metadata)(
      await new Response(form.get("metadata")).text(),
    );
    const session = sessions.get(metadata.assets?.jwt ?? "");
    const files = session?.files ?? new Map<string, string>();
    if ([...files.values()].some((hash) => !uploaded.has(`${key} ${hash}`)))
      return refuse(400, 10021, "The files are not complete.");
    const isGone = ({ type, id = "", index_name = "" }: Metadata["bindings"][number]) =>
      (type === "d1" && !account.databases.has(id)) ||
      (type === "vectorize" && !account.indexes.has(index_name));
    if (metadata.bindings.some(isGone)) return refuse(400, 10021, "It is bound to nothing.");
    const given = new Set(metadata.bindings.map(({ name }) => name));
    const kept = scripts
      .get(key)
      ?.bindings.filter(
        ({ type, name }) => metadata.keep_bindings.includes(type) && !given.has(name),
      );
    const script: FakeScript = {
      ...metadata,
      bindings: [...metadata.bindings, ...(kept ?? [])],
      code: await new Response(form.get(metadata.main_module)).text(),
      files,
    };
    scripts.set(key, script);
    const version = `${key} ${bindingOf(script, "VERSION")?.json?.id}`;
    if (!behind.has(version)) behind.set(version, script);
    return answer({});
  }

  async function scriptsApi(
    request: Request,
    [namespace = "", name, part, secretName]: readonly string[],
  ) {
    if (name === undefined)
      return answer(
        [...scripts].flatMap(([key, { tags }]) => {
          const [space, id = ""] = key.split("/");
          return space === namespace ? [{ id, tags }] : [];
        }),
      );
    const key = `${namespace}/${name}`;
    const script = scripts.get(key);
    if (part === "assets-upload-session") {
      const { manifest } = await Schema.decodeUnknownPromise(Manifest)(await request.json());
      const files = new Map(Object.entries(manifest).map(([path, { hash }]) => [path, hash]));
      const jwt = `session-${sessions.size}`;
      sessions.set(jwt, { script: key, files });
      const wanted = [...new Set(files.values())].filter((hash) => !uploaded.has(`${key} ${hash}`));
      return answer({ jwt, buckets: wanted.map((hash) => [hash]) });
    }
    if (request.method === "PUT" && part === undefined) return putScript(key, request);
    if (request.method === "GET" && part === undefined)
      return answer({ script: script ? { id: name, tags: script.tags } : null });
    if (!script) return refuse(404, 10007, "This Worker does not exist on your account.");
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
    return answer(null);
  }

  async function objectsApi(request: Request, key: string, url: URL) {
    if (key === "") {
      const prefix = url.searchParams.get("prefix") ?? "";
      return answer(
        [...objects].flatMap(([key, { byteLength: size }]) =>
          key.startsWith(prefix) ? [{ key, size }] : [],
        ),
      );
    }
    if (request.method === "PUT") {
      objects.set(key, new Uint8Array(await request.arrayBuffer()));
      return answer({});
    }
    const found = objects.get(key);
    return found ? new Response(found) : refuse(404, 10007, "The specified key does not exist.");
  }

  async function api(request: Request, url: URL) {
    if (requestsLeft < 1) return refuse(429, 971, "Please wait and consider throttling.");
    const path = url.pathname.replace(`/client/v4/accounts/${accountId}/`, "");
    const namespaced = /^workers\/dispatch\/namespaces\/([^/]+)\/scripts\/?(.*)$/u.exec(path);
    if (namespaced) {
      const [, namespace = "", rest = ""] = namespaced;
      return scriptsApi(request, [namespace, ...rest.split("/").filter(Boolean)]);
    }
    const values = `storage/kv/namespaces/${installation.directory}/values/`;
    if (path.startsWith(values)) {
      const key = decodeURIComponent(path.slice(values.length));
      if (request.method === "PUT") directory.add(key);
      else directory.delete(key);
      return answer({});
    }
    if (path === `storage/kv/namespaces/${installation.directory}/keys`)
      return answer([...directory].map((name) => ({ name })));
    if (path === "workers/assets/upload") {
      const session = sessions.get(request.headers.get("authorization")?.slice(7) ?? "");
      if (!session) return refuse(401, 10000, "Authentication error");
      for (const hash of (await request.formData()).keys())
        uploaded.add(`${session.script} ${hash}`);
      return answer({});
    }
    const builds = `r2/buckets/${installation.builds}/`;
    if (path.startsWith(`${builds}objects`))
      return objectsApi(request, path.slice(`${builds}objects/`.length), url);
    if (path === `${builds}jobs`) {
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
    if (!pakshi) return new Response("Not online", { status: 503 });
    if (script.code.includes("throw"))
      return new Response("Error: It can't start.", { status: 500 });
    if (script.files.has(path)) return new Response(script.files.get(path));
    const runtime = scripts.get(`${installation.runtimes}/${pakshi.project}`);
    if (!runtime) return new Response("no Runtime", { status: 502 });
    if (path === "/pakshi/release") return Response.json({ release: pakshi.release });
    const headers = { "Pakshi-Version": bindingOf(script, "VERSION")?.json?.id ?? "" };
    if (script.code === "broken page")
      return new Response("Something went wrong", { status: 500, headers });
    const secrets = script.bindings.flatMap(({ type, name, text }) =>
      type === "secret_text" && name !== "PAKSHI_SECRET" ? [[name, text]] : [],
    );
    const trusted =
      bindingOf(script, "PAKSHI_SECRET")?.text === bindingOf(runtime, "PAKSHI_SECRET")?.text;
    return Response.json(
      { page: script.code, release: pakshi.release, secrets: Object.fromEntries(secrets), trusted },
      { headers },
    );
  }

  async function askRuntime(name: string, request: Request, url: URL) {
    const isCandidate = request.headers.has("Pakshi-Candidate");
    const key = `${isCandidate ? installation.runtimeCandidates : installation.runtimes}/${name}`;
    const script =
      behind.get(`${key} ${request.headers.get("Pakshi-Version")}`) ?? scripts.get(key);
    const database = account.databases.get((script && bindingOf(script, "DB")?.id) ?? "");
    if (!script || !database) return new Response("Nothing here", { status: 404 });
    const version: FakeVersion = {
      ...script,
      id: bindingOf(script, "VERSION")?.json?.id ?? "",
      workerFirst: script.assets?.config.run_worker_first === true,
      modules: [],
      annotations: { "workers/tag": "" },
      bindings: script.bindings.map(({ name, type, text }) => ({
        name,
        type,
        ...(text && { text }),
      })),
    };
    if (url.pathname.startsWith("/studio/")) {
      const file = version.workerFirst ? version.files.get(url.pathname) : undefined;
      return new Response(file, { status: file ? 200 : 404 });
    }
    if (url.pathname !== "/deploy/candidate")
      return fakeRuntime(version, database, request, account.files);
    const { ok } = await fakeRuntime(
      version,
      database,
      new Request(new URL("/deploy/status", url), { headers: request.headers }),
      account.files,
    );
    if (!ok) return new Response("Not found", { status: 404 });
    const page = openSite(
      scripts.get(`${installation.siteCandidates}/${name}`),
      url.searchParams.get("path") ?? "",
    );
    return Response.json({
      status: page.status,
      version: page.headers.get("Pakshi-Version"),
      text: await page.text(),
    });
  }

  const visit = (project: string, path = "/") =>
    openSite(scripts.get(`${installation.sites}/${project}`), path);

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
    if (domain.join(".") === installation.studioDomain) return askRuntime(name, request, url);
    if (domain.join(".") === installation.sitesDomain) return visit(name, url.pathname);
    const response = await api(request, url);
    response.headers.set("Ratelimit", `"default";r=${requestsLeft};t=1`);
    return response;
  };

  return {
    token: account.token,
    fetch,
    scripts,
    directory,
    objects,
    databases: account.databases,
    buckets: account.buckets,
    indexes: account.indexes,
    /** What a visitor gets. */
    visit,
    /** Does something else right before the next request to a path. */
    before(path: string, work: () => Promise<void>) {
      interruption = { path, work };
    },
    allowRequests(left: number) {
      requestsLeft = left;
    },
  };
}
export type FakeCloud = ReturnType<typeof fakeCloud>;
