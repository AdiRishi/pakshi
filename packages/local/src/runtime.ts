import { createHash } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ReadableStream, type ReadableStreamDefaultController } from "node:stream/web";

import {
  addedModulesFile,
  fromPakshi,
  isTruePath,
  localProofHeader,
  noAddedModules,
  workerCompatibility,
} from "@repo/definition/hosting";
import { newSecret } from "@repo/definition/values";
import { handlerName } from "@repo/definition/wire";
import {
  convertV4MiniflareOptions,
  Miniflare,
  Response as WorkerResponse,
  type LegacyWorkerOptions,
  type V4FetchHandler,
  type V4ServiceDesignator,
  type Request as WorkerRequest,
} from "miniflare";

import { freePort } from "./free-port.ts";
import type { LocalTax } from "./local-tax.ts";
import { connectToRuntime, studioOf, type RuntimeClient } from "./runtime-client.ts";

/**
 * How the Runtime reaches the site: with a function that has to say who asks (see `SiteCaller`), or as
 * the Worker of another process on this computer, with a binding as online. A server for development
 * loses the `props` of a binding, so a request to one brings `proof` in its headers, and the site asks
 * this Runtime whether that is true.
 */
export type SiteDoor =
  | ((request: Request, proof: Readonly<Record<string, string>>) => Promise<Response>)
  | { readonly worker: string };

interface Options {
  /** The Runtime Worker, built into one file. */
  readonly worker: string;
  /** The file with the modules that the site added. Without it, there are none. */
  readonly added?: string;
  readonly tax?: LocalTax;
  /** The folder with Studio's files. Without it, nobody can open Studio. */
  readonly studioFiles?: string;
  /** Keeps the data in this folder. Without it, everything is gone at the end. */
  readonly storage?: string;
  readonly site: SiteDoor;
  /** Where visitors open the site. */
  readonly address: string;
  /** Without it, or if something else uses it, any port that is free. */
  readonly port?: number | undefined;
  /** Lets a site in another process ask it under this name, as the one that Vite runs. */
  readonly sharedAs?: string;
  /** The folder in which other processes look for the Workers of this computer, if it isn't the usual one. */
  readonly workersList?: string;
}

export interface LocalRuntime extends RuntimeClient {
  readonly url: string;
  readonly studio: string;
  /** The headers that `SiteDoor` speaks of. */
  readonly proof: Readonly<Record<string, string>>;
  /** Asks the site for something as this Runtime does. `null` while its server starts or loads it again. */
  readonly askSite: (path: string) => Promise<Response | null>;
  /** Asks what only the site may ask. */
  readonly ask: (request: Request) => Promise<Response>;
  readonly stop: () => Promise<void>;
}

/** Miniflare has classes of its own for requests and responses, and Node doesn't accept them. */
async function fromWorker(request: WorkerRequest) {
  const { method, url, headers } = request;
  const hasBody = method !== "GET" && method !== "HEAD";
  return new Request(url, {
    method,
    headers: [...headers],
    ...(hasBody && { body: await request.arrayBuffer() }),
  });
}
async function toWorker(response: Response) {
  const { status, headers } = response;
  return new WorkerResponse(await response.arrayBuffer(), { status, headers: [...headers] });
}

/** Lets the site in, and says to it which requests are from this Runtime. */
const doorCode = `
export default {
  fetch(request, env) {
    if (new URL(request.url).pathname !== "${isTruePath}") return env.PAKSHI.fetch(request);
    const isTrue = request.headers.get("${localProofHeader}") === env.PROOF;
    return new Response(null, { headers: { "${localProofHeader}": String(isTrue) } });
  },
};
`;

/** Only the calculator copy of the site has no network access or bindings. */
const askSiteCode = `
export default {
  async fetch(request, env) {
    if (env.TAX && new URL(request.url).pathname === "/pakshi/handle") {
      const { handler } = await request.clone().json();
      if (handler.startsWith("${handlerName("provider", "tax.")}")) return env.TAX.fetch(request);
    }
    return env.SITE.fetch(request);
  },
};
`;

/** The test Worker leaves its keys in the same bucket as the Runtime. */
export const r2Buckets = { FILES: "files" };

const offline = () => new WorkerResponse("Nothing leaves this computer.", { status: 403 });

/** Vitest takes Miniflare's v4 options and converts them as we do in development. */
export function simulatedRuntime(
  options: Pick<Options, "worker" | "added" | "address" | "tax"> & {
    readonly name: string;
    readonly storageKey?: string;
    readonly studioAddress: string;
    readonly site: V4ServiceDesignator;
    readonly assets?: string;
    readonly studioChanges?: V4FetchHandler;
  },
): LegacyWorkerOptions {
  const { name, worker, added = noAddedModules, address, studioAddress, site, assets } = options;
  return {
    name,
    ...workerCompatibility,
    modules: [
      // workerd treats every export of the entry module as a handler, including capability flags.
      {
        type: "ESModule",
        path: "worker.js",
        contents: 'export { default, SiteObject, NightlyBackup } from "./runtime.js";',
      },
      { type: "ESModule", path: "runtime.js", contents: worker },
      { type: "ESModule", path: addedModulesFile, contents: added },
    ],
    r2Buckets,
    durableObjects: {
      OBJECT: {
        className: "SiteObject",
        useSQLite: true,
        ...(options.storageKey && { unsafeUniqueKey: options.storageKey }),
      },
    },
    images: { binding: "IMAGES" },
    bindings: {
      ...options.tax?.settings,
      // The local shell always calls itself "local", even when module code changes.
      PAKSHI_VERSION: createHash("sha256").update(worker).update("\0").update(added).digest("hex"),
      SIMULATED: "true",
      SITE_ADDRESS: address,
      STUDIO_ADDRESS: studioAddress,
    },
    serviceBindings: {
      SITE: site,
      ...(assets !== undefined && { ASSETS: assets }),
      ...(options.studioChanges && { STUDIO_CHANGES: options.studioChanges }),
    },
    outboundService: offline,
  };
}

/** EventSource reconnects to the same address when a new bundle replaces the local Runtime. */
function buildChanges() {
  let current: Uint8Array | undefined;
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  return {
    listen(this: void) {
      let stream: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
          streams.add(controller);
          if (current) controller.enqueue(current);
        },
        cancel() {
          streams.delete(stream);
        },
      });
      return new WorkerResponse(body, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
      });
    },
    changed() {
      current = new TextEncoder().encode(`data: ${crypto.randomUUID()}\n\n`);
      for (const stream of streams) stream.enqueue(current);
    },
    close() {
      for (const stream of streams) stream.close();
      streams.clear();
    },
  };
}

/**
 * Miniflare uses this key for both the directory and the object IDs inside it. Older sites used
 * the Worker's name, which changes with the checkout so running copies can find their own Worker.
 */
async function storageKey(storage: string, name: string) {
  const current = `${name}-SiteObject`;
  const legacy = /^pakshi-runtime-[a-f0-9]{8}-runtime-SiteObject$/u;
  if (!legacy.test(current)) return current;
  const directory = join(storage, "do");
  await mkdir(directory, { recursive: true });
  const entries = await readdir(directory);
  if (entries.includes("pakshi-SiteObject")) return "pakshi-SiteObject";
  const keys = entries.filter((key) => legacy.test(key));
  if (keys.includes(current)) return current;
  if (keys.length > 1)
    throw new Error(
      "More than one site database exists in .pakshi/data/do. Keep only the one you want in this copy and move the others somewhere safe.",
    );
  return keys[0] ?? "pakshi-SiteObject";
}

/** Runs Pakshi's Runtime on this computer. It simulates payments and emails, and nothing leaves. */
export async function startLocalRuntime(options: Options): Promise<LocalRuntime> {
  const { studioFiles, storage, address, sharedAs, site } = options;
  // Miniflare could choose one itself, but emails to staff have links to Studio in them.
  const { hostname: siteHost, port: sitePort } = new URL(address);
  const port = await freePort(options.port, Number(sitePort));
  // Different ports alone let the editor's preview cookie reach the storefront.
  const studioHost = siteHost === "127.0.0.1" ? "localhost" : "127.0.0.1";
  const url = `http://${studioHost}:${port}/`;
  // What the site asks. Only a binding in this process can open the Runtime's door for sites.
  const door = sharedAs ?? "pakshi-door";
  const name = `${door}-runtime`;
  const studio = `${door}-studio`;
  const tax = `${door}-tax`;
  const proof = { [localProofHeader]: newSecret() };
  const siteBinding =
    typeof site === "function"
      ? async (request: WorkerRequest) => toWorker(await site(await fromWorker(request), proof))
      : { name: site.worker, props: fromPakshi };
  const asker = `${door}-asker`;
  const changes = buildChanges();
  const { workers } = convertV4MiniflareOptions({
    workers: [
      simulatedRuntime({
        ...options,
        name,
        ...(storage && { storageKey: await storageKey(storage, name) }),
        studioAddress: url,
        studioChanges: changes.listen,
        site: options.tax ? asker : siteBinding,
        ...(studioFiles !== undefined && { assets: studio }),
      }),
      ...(options.tax
        ? [
            {
              name: tax,
              ...workerCompatibility,
              modules: true,
              script: options.tax.code,
              outboundService: offline,
            },
          ]
        : []),
      {
        name: door,
        ...workerCompatibility,
        modules: true,
        script: doorCode,
        serviceBindings: { PAKSHI: { name, props: { door: "site" } } },
        bindings: { PROOF: proof[localProofHeader] },
      },
      {
        name: asker,
        ...workerCompatibility,
        modules: true,
        script: askSiteCode,
        serviceBindings: {
          SITE: siteBinding,
          ...(options.tax && { TAX: { name: tax, props: fromPakshi } }),
        },
      },
    ],
  });
  // Miniflare drops the `props` of a binding to a Worker with assets.
  if (studioFiles !== undefined)
    workers.push({
      config: {
        name: studio,
        ...workerCompatibility,
        manifest: {
          mainModule: "worker.js",
          modules: { "worker.js": { type: "esm", contents: "export default {}" } },
        },
        assets: { directory: studioFiles, hasUserWorker: false },
      },
    });
  const miniflare = new Miniflare({
    host: "127.0.0.1",
    port,
    cf: false,
    enableDevRegistry: sharedAs !== undefined,
    ...(options.workersList !== undefined && { unsafeDevRegistryPath: options.workersList }),
    // Otherwise Miniflare refuses the forms of a site that isn't on localhost, as in tests.
    unsafeCdnCgiAllowedHosts: [siteHost],
    ...(storage && { resourcePersistencePath: storage }),
    workers,
  });
  await miniflare.ready.catch(async (cause: unknown) => {
    // Its own server would go on listening, and the process could never end. It fails with the same error.
    await miniflare.dispose().catch(() => {});
    throw cause;
  });
  const [sitesDoor, sitesAsker] = await Promise.all([
    miniflare.getWorker(door),
    miniflare.getWorker(asker),
  ]);

  const bucket = await miniflare.getR2Bucket("FILES", name);
  const client = connectToRuntime({
    send: (request) => fetch(request),
    address: url,
    leave: (file) => bucket.put(file, ""),
  });

  return {
    ...client,
    async use(definition, options) {
      await client.use(definition, options);
      changes.changed();
    },
    url,
    studio: studioOf(url),
    proof,
    async askSite(path) {
      const answer = await sitesAsker.fetch(new URL(path, address).href).catch(() => null);
      if (!answer) return null;
      return new Response(await answer.text(), {
        status: answer.status,
        headers: [...answer.headers],
      });
    },
    async ask(request) {
      const { method, url: address, headers } = request;
      const answer = await sitesDoor.fetch(address, {
        method,
        headers: [...headers],
        redirect: "manual",
        ...(request.body && { body: await request.arrayBuffer() }),
      });
      const body =
        answer.status === 204 || answer.status === 304 ? null : await answer.arrayBuffer();
      return new Response(body, { status: answer.status, headers: [...answer.headers] });
    },
    stop() {
      changes.close();
      return miniflare.dispose();
    },
  };
}
