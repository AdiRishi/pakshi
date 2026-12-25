import { randomBytes } from "node:crypto";

import { workerCompatibility, type OutgoingEmail, type SiteDefinition } from "@repo/definition";
import {
  Miniflare,
  Response as WorkerResponse,
  type MiniflareWorkerConfig,
  type Request as WorkerRequest,
} from "miniflare";

/** The name under which a site that runs in another process finds this Runtime. */
export const localRuntimeName = "pakshi-runtime";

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
  /** What the site and the Runtime share. */
  readonly secret?: string;
  /** Lets a site in another process find it, as the one that Vite runs. */
  readonly shared?: boolean;
}

export interface LocalRuntime {
  readonly url: string;
  /** Opens Studio as an owner, without a password. It works on this computer only. */
  readonly studio: string;
  readonly secret: string;
  /** Asks what only the site may ask. */
  readonly ask: (request: Request) => Promise<Response>;
  /** Makes this definition live. It throws with the reason if it can't work. */
  readonly use: (definition: SiteDefinition) => Promise<void>;
  /** What the site has sent, the oldest first. */
  readonly emails: () => Promise<readonly OutgoingEmail[]>;
  /** Runs the jobs that are due. */
  readonly settle: () => Promise<void>;
  /** Moves the clock, and runs what falls due on the way. */
  readonly advanceTo: (time: Date) => Promise<void>;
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

const door = "pakshi-door";

const text = (value: string) => ({ type: "text" as const, value });
const oneFile = (contents: string) => ({
  mainModule: "worker.js",
  modules: { "worker.js": { type: "esm" as const, contents } },
});

/** Runs Pakshi's Runtime on this computer. It simulates payments and emails, and nothing leaves. */
export async function startLocalRuntime(options: Options): Promise<LocalRuntime> {
  const { worker, studioFiles, storage, site, address, shared = false } = options;
  const secret = options.secret ?? randomBytes(32).toString("hex");
  const token = randomBytes(32).toString("hex");
  const runtime: MiniflareWorkerConfig = {
    name: localRuntimeName,
    ...workerCompatibility,
    manifest: oneFile(worker),
    env: {
      DB: { type: "d1", id: "site" },
      FILES: { type: "r2", name: "files" },
      IMAGES: { type: "images" },
      SITE: {
        type: "fetcher",
        handler: async (request) => toWorker(await site(await fromWorker(request))),
      },
      SITE_ADDRESS: text(address),
      PAKSHI_SECRET: text(secret),
      // The same at every start, so that a developer stays signed in to Studio.
      PAKSHI_KEY: text("only for development on this computer"),
      DEPLOY_TOKEN: text(token),
      PAKSHI_VERSION: text("local"),
      SIMULATED: text("true"),
      ...(studioFiles !== undefined && { STUDIO: { type: "assets" as const } }),
    },
    ...(studioFiles !== undefined && {
      assets: { directory: studioFiles, hasUserWorker: true, runWorkerFirst: true },
    }),
  };
  const miniflare = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    cf: false,
    enableDevRegistry: shared,
    ...(storage && { resourcePersistencePath: storage }),
    workers: [
      {
        config: runtime,
        dev: {
          outboundService: {
            type: "fetcher",
            handler: () => new WorkerResponse("Nothing leaves this computer.", { status: 403 }),
          },
        },
      },
      {
        // Only a binding reaches the site's side of the Runtime, and Node has none.
        config: {
          name: door,
          ...workerCompatibility,
          manifest: oneFile(
            "export default { fetch: (request, env) => env.PAKSHI.fetch(request) }",
          ),
          env: { PAKSHI: { type: "worker", worker: localRuntimeName, exportName: "SiteApi" } },
        },
      },
    ],
  });
  const { href: url } = await miniflare.ready;
  const sitesDoor = await miniflare.getWorker(door);

  const send = async (method: "GET" | "POST", path: string, body?: string) => {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { Authorization: `Bearer ${token}` },
      ...(body !== undefined && { body }),
    });
    const answer = await response.text();
    if (response.status === 422) throw new Error(JSON.parse(answer).refused);
    if (!response.ok) throw new Error(`The local Runtime failed at ${path}. ${answer}`);
    return answer;
  };
  const post = (path: string, body?: string) => send("POST", path, body);

  return {
    url,
    studio: new URL("/simulation/studio", url).href,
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
    use: async (definition) => {
      const prepared = await post("/deploy/prepare", JSON.stringify(definition));
      await post("/deploy/activate", prepared);
    },
    emails: async () => JSON.parse(await send("GET", "/simulation/emails")),
    async settle() {
      await post("/simulation/settle");
    },
    async advanceTo(time) {
      await post("/simulation/advance", JSON.stringify({ to: time.getTime() }));
    },
    stop: () => miniflare.dispose(),
  };
}
