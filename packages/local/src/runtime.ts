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
import {
  Miniflare,
  Response as WorkerResponse,
  type MiniflareWorkerConfig,
  type Request as WorkerRequest,
} from "miniflare";

import { freePort } from "./free-port.ts";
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

const text = (value: string) => ({ type: "text" as const, value });
const script = (contents: string) => ({ type: "esm" as const, contents });
const oneFile = (contents: string) => ({
  mainModule: "worker.js",
  modules: { "worker.js": script(contents) },
});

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

/** What a Runtime on this computer has as text, here and in the tests of a site. */
export const simulatedTexts = {
  PAKSHI_VERSION: "local",
  SIMULATED: "true",
};
export const nothingLeaves = () =>
  new WorkerResponse("Nothing leaves this computer.", { status: 403 });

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

/** Runs Pakshi's Runtime on this computer. It simulates payments and emails, and nothing leaves. */
export async function startLocalRuntime(options: Options): Promise<LocalRuntime> {
  const { worker, added = noAddedModules, studioFiles, storage, address, sharedAs } = options;
  // Miniflare could choose one itself, but emails to staff have links to Studio in them.
  const port = await freePort(options.port);
  const url = `http://127.0.0.1:${port}/`;
  // What the site asks. Only a binding in this process can open the Runtime's door for sites.
  const door = sharedAs ?? "pakshi-door";
  const name = `${door}-runtime`;
  const studio = `${door}-studio`;
  const proof = { [localProofHeader]: newSecret() };
  const { site } = options;
  const siteBinding =
    typeof site === "function"
      ? {
          type: "fetcher" as const,
          handler: async (request: WorkerRequest) =>
            toWorker(await site(await fromWorker(request), proof)),
        }
      : { type: "worker" as const, worker: site.worker, props: fromPakshi };
  const asker = `${door}-asker`;
  const changes = buildChanges();
  const runtime: MiniflareWorkerConfig = {
    name,
    ...workerCompatibility,
    manifest: {
      mainModule: "worker.js",
      modules: { "worker.js": script(worker), [addedModulesFile]: script(added) },
    },
    exports: { SiteObject: { type: "durable-object", storage: "sqlite" } },
    env: {
      OBJECT: { type: "durable-object", worker: name, exportName: "SiteObject" },
      FILES: { type: "r2", name: "files" },
      IMAGES: { type: "images" },
      SITE: siteBinding,
      SITE_ADDRESS: text(address),
      STUDIO_ADDRESS: text(url),
      STUDIO_CHANGES: { type: "fetcher", handler: changes.listen },
      ...Object.fromEntries(
        Object.entries(simulatedTexts).map(([name, value]) => [name, text(value)]),
      ),
      ...(studioFiles !== undefined && { ASSETS: { type: "worker" as const, worker: studio } }),
    },
  };
  const miniflare = new Miniflare({
    host: "127.0.0.1",
    port,
    cf: false,
    enableDevRegistry: sharedAs !== undefined,
    ...(options.workersList !== undefined && { unsafeDevRegistryPath: options.workersList }),
    // Otherwise Miniflare refuses the forms of a site that isn't on localhost, as in tests.
    unsafeCdnCgiAllowedHosts: [new URL(address).hostname],
    ...(storage && { resourcePersistencePath: storage }),
    workers: [
      {
        config: runtime,
        dev: { outboundService: { type: "fetcher", handler: nothingLeaves } },
      },
      {
        config: {
          name: door,
          ...workerCompatibility,
          manifest: oneFile(doorCode),
          env: {
            PAKSHI: { type: "worker", worker: name, props: { door: "site" } },
            PROOF: text(proof[localProofHeader]),
          },
        },
      },
      {
        config: {
          name: asker,
          ...workerCompatibility,
          manifest: oneFile("export default { fetch: (request, env) => env.SITE.fetch(request) }"),
          env: { SITE: siteBinding },
        },
      },
      // Miniflare drops the `props` of a binding to a Worker that has files, as the Runtime has them
      // on Cloudflare. So these are in a Worker of their own.
      ...(studioFiles === undefined
        ? []
        : [
            {
              config: {
                name: studio,
                ...workerCompatibility,
                manifest: oneFile("export default {}"),
                assets: { directory: studioFiles, hasUserWorker: false },
              },
            },
          ]),
    ],
  });
  await miniflare.ready;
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
