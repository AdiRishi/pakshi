import { randomBytes } from "node:crypto";

import { workerCompatibility } from "@repo/definition/hosting";
import {
  Miniflare,
  Response as WorkerResponse,
  type MiniflareWorkerConfig,
  type Request as WorkerRequest,
} from "miniflare";

import { freePort } from "./free-port.ts";
import { connectToRuntime, studioOf, type RuntimeClient } from "./runtime-client.ts";

interface Options {
  /** The Runtime Worker, built into one file. */
  readonly worker: string;
  /** The folder with Studio's files. Without it, nobody can open Studio. */
  readonly studioFiles?: string;
  /** Keeps the data in this folder. Without it, everything is gone at the end. */
  readonly storage?: string;
  /** Runs the site's handlers. */
  readonly site: (request: Request) => Promise<Response>;
  /** Where visitors open the site. */
  readonly address: string;
  /** Without it, or if something else uses it, any port that is free. */
  readonly port?: number | undefined;
  /** What the site and the Runtime share. */
  readonly secret?: string;
  /** Lets a site in another process ask it under this name, as the one that Vite runs. */
  readonly sharedAs?: string;
}

export interface LocalRuntime extends RuntimeClient {
  readonly url: string;
  readonly studio: string;
  readonly secret: string;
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
const oneFile = (contents: string) => ({
  mainModule: "worker.js",
  modules: { "worker.js": { type: "esm" as const, contents } },
});

/** What a Runtime on this computer has as text, here and in the tests of a site. */
export const simulatedTexts = {
  // The same at every start, so that a developer stays signed in to Studio.
  PAKSHI_KEY: "only for development on this computer",
  PAKSHI_VERSION: "local",
  SIMULATED: "true",
};
export const nothingLeaves = () =>
  new WorkerResponse("Nothing leaves this computer.", { status: 403 });

/** Runs Pakshi's Runtime on this computer. It simulates payments and emails, and nothing leaves. */
export async function startLocalRuntime(options: Options): Promise<LocalRuntime> {
  const { worker, studioFiles, storage, site, address, sharedAs } = options;
  // Miniflare could choose one itself, but emails to staff have links to Studio in them.
  const port = await freePort(options.port);
  const url = `http://127.0.0.1:${port}/`;
  // What the site asks. Only a binding in this process can open the Runtime's door for sites.
  const door = sharedAs ?? "pakshi-door";
  const name = `${door}-runtime`;
  const studio = `${door}-studio`;
  const secret = options.secret ?? randomBytes(32).toString("hex");
  const runtime: MiniflareWorkerConfig = {
    name,
    ...workerCompatibility,
    manifest: oneFile(worker),
    exports: { SiteObject: { type: "durable-object", storage: "sqlite" } },
    env: {
      OBJECT: { type: "durable-object", worker: name, exportName: "SiteObject" },
      FILES: { type: "r2", name: "files" },
      IMAGES: { type: "images" },
      SITE: {
        type: "fetcher",
        handler: async (request) => toWorker(await site(await fromWorker(request))),
      },
      SITE_ADDRESS: text(address),
      STUDIO_ADDRESS: text(url),
      PAKSHI_SECRET: text(secret),
      ...Object.fromEntries(
        Object.entries(simulatedTexts).map(([name, value]) => [name, text(value)]),
      ),
      ...(studioFiles !== undefined && { STUDIO: { type: "worker" as const, worker: studio } }),
    },
  };
  const miniflare = new Miniflare({
    host: "127.0.0.1",
    port,
    cf: false,
    enableDevRegistry: sharedAs !== undefined,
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
          manifest: oneFile(
            "export default { fetch: (request, env) => env.PAKSHI.fetch(request) }",
          ),
          env: { PAKSHI: { type: "worker", worker: name, props: { door: "site" } } },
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
  const sitesDoor = await miniflare.getWorker(door);

  const bucket = await miniflare.getR2Bucket("FILES", name);
  const client = connectToRuntime({
    send: (request) => fetch(request),
    address: url,
    leave: (file) => bucket.put(file, ""),
  });

  return {
    ...client,
    url,
    studio: studioOf(url),
    secret,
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
    stop: () => miniflare.dispose(),
  };
}
