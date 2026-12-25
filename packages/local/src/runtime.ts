import { randomBytes } from "node:crypto";

import {
  deployerKeyMinutes,
  newDeployerKey,
  workerCompatibility,
  type OutgoingEmail,
  type SiteDefinition,
} from "@repo/definition";
import {
  Miniflare,
  Response as WorkerResponse,
  type MiniflareWorkerConfig,
  type Request as WorkerRequest,
} from "miniflare";

interface Options {
  /** The Runtime Worker, built into one file. */
  readonly worker: string;
  /** Keeps the data in this folder. Without it, everything is gone at the end. */
  readonly storage?: string;
  /** Runs the site's handlers. */
  readonly site: (request: Request) => Promise<Response>;
  /** Where visitors open the site. */
  readonly address: string;
  /** What the site and the Runtime share. */
  readonly secret?: string;
  /** Lets a site in another process find it under this name, as the one that Vite runs. */
  readonly sharedAs?: string;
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
  /** Signs in to the site's own account, and gives the value of the session's cookie. */
  readonly signIn: (accountId: string) => Promise<string>;
  /** Does what a buyer does on the payment page, and says where they come back to. */
  readonly pay: (
    url: string,
    outcome: "paid" | "declined" | "cancelled",
  ) => Promise<{ returnedTo: string }>;
  /** Gives all of a payment back. */
  readonly refund: (payment: string) => Promise<void>;
  /** The simulated bank refuses renewals from now on. */
  readonly declineRenewals: () => Promise<void>;
  /** Runs the jobs that are due. */
  readonly settle: () => Promise<void>;
  /** Moves the clock, and runs what falls due on the way. */
  readonly advanceTo: (time: Date) => Promise<void>;
  /** Asks what Studio asks, as the developer who is signed in there. */
  readonly askAsStaff: (path: string, init: RequestInit) => Promise<Response>;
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
  const { worker, storage, site, address, sharedAs } = options;
  const name = sharedAs ?? "pakshi-runtime";
  const secret = options.secret ?? randomBytes(32).toString("hex");
  const runtime: MiniflareWorkerConfig = {
    name,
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
      PAKSHI_VERSION: text("local"),
      SIMULATED: text("true"),
    },
  };
  const miniflare = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    cf: false,
    enableDevRegistry: sharedAs !== undefined,
    // Otherwise Miniflare refuses the forms of a site that isn't on localhost, as in tests.
    unsafeCdnCgiAllowedHosts: [new URL(address).hostname],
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
          env: { PAKSHI: { type: "worker", worker: name, exportName: "SiteApi" } },
        },
      },
    ],
  });
  const { href: url } = await miniflare.ready;
  const sitesDoor = await miniflare.getWorker(door);

  const database = await miniflare.getD1Database("DB", name);
  let known = { key: "", until: 0 };
  /** The Runtime takes orders from whoever can write into its database, as when it is deployed. */
  const readKey = async () => {
    if (known.until > Date.now()) return known.key;
    const { key, statements } = await newDeployerKey();
    await database.batch(statements.map((statement) => database.prepare(statement)));
    known = { key, until: Date.now() + deployerKeyMinutes * 60_000 };
    return key;
  };

  const send = async (method: "GET" | "POST", path: string, body?: string) => {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { Authorization: `Bearer ${await readKey()}` },
      ...(body !== undefined && { body }),
    });
    const answer = await response.text();
    if (response.status === 422) throw new Error(JSON.parse(answer).refused);
    if (!response.ok) throw new Error(`The local Runtime failed at ${path}. ${answer}`);
    return answer;
  };
  const post = (path: string, body?: string) => send("POST", path, body);

  const studio = new URL("/simulation/studio", url).href;
  let signedIn: Promise<string> | undefined;
  const signInAsStaff = async () => {
    const response = await fetch(studio, { redirect: "manual" });
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  };

  return {
    url,
    studio,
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
    signIn: (accountId) => post("/simulation/sign-in", JSON.stringify({ account: accountId })),
    async pay(address, outcome) {
      const answer = await post("/simulation/pay", JSON.stringify({ url: address, outcome }));
      // What a request leaves for later has begun by now, so this finds it.
      await post("/simulation/settle");
      return JSON.parse(answer);
    },
    async refund(payment) {
      await post("/simulation/refund", JSON.stringify({ payment }));
      await post("/simulation/settle");
    },
    async declineRenewals() {
      await post("/simulation/decline-renewals");
    },
    async settle() {
      await post("/simulation/settle");
    },
    async advanceTo(time) {
      await post("/simulation/advance", JSON.stringify({ to: time.getTime() }));
    },
    async askAsStaff(path, init) {
      signedIn ??= signInAsStaff();
      const headers = { Origin: new URL(url).origin, Cookie: await signedIn };
      return fetch(new URL(path, url), { ...init, headers });
    },
    stop: () => miniflare.dispose(),
  };
}
