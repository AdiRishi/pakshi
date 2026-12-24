import "./offline.ts";
import assert from "node:assert/strict";
import {
  globSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { StaffConfig } from "@repo/content-contract";
import { sealBuild, type ReleaseBuild } from "@repo/release-format";
import { sharedPackages } from "@repo/runtime-assembly";
import {
  deploy,
  destroy,
  standaloneWorkers,
  type OpenHost,
  type OperatorSettings,
} from "@repo/standalone";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { buildProviders } from "alchemy/Alchemist/Operations";
import { inMemoryState } from "alchemy/State";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { build } from "esbuild";

import { freePort, target } from "./ports.ts";
import { routedAccount } from "./routed.ts";

export { target };

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
  bundle: true,
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker"],
  format: "esm",
  external: ["cloudflare:*", "node:*", ...sharedPackages],
  write: false,
});
export const bundle = { ...target, runtimeSource: outputFiles[0]?.text ?? "" };

const pages = (page: string) => `import { WorkerEntrypoint } from "cloudflare:workers";
export default class Site extends WorkerEntrypoint {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/__pakshi/auth/")) return this.env.PAKSHI.request("auth", request);
    if (pathname.startsWith("/call/")) {
      const [, , module, operation] = pathname.split("/");
      const credentials = {
        cookie: request.headers.get("cookie") ?? undefined,
        guest: request.headers.get("x-guest") ?? undefined,
      };
      const input = await request.json();
      return Response.json(await this.env.PAKSHI.invoke({ module, operation, input, credentials }));
    }
    if (pathname === "/api/ready")
      return new Response(this.env.PAKSHI_BUILD_ID + ":" + (await (await this.env.PAKSHI.fetch("http://runtime/ready")).text()));
    if (pathname.startsWith("/setting/"))
      return new Response(this.env["PAKSHI_SITE_" + pathname.split("/")[2]] ?? "none");
    if (pathname === "/release") return new Response(this.env.PAKSHI_RELEASE);
    return new Response(${JSON.stringify(page)});
  }
  async pakshi({ handler, input }) {
    if (handler === "schedule:broken") throw new Error("The printer is off.");
    const operation = "commit";
    const values = { handler, manual: input.manual };
    await this.env.PAKSHI.invoke({ module: "data", operation, input: [
      { type: "create", collection: "reports", id: crypto.randomUUID(), values },
    ] });
    return null;
  }
}`;

export function seal(
  page: string,
  config: ReleaseBuild["config"],
  extra: Partial<Pick<ReleaseBuild, "settings" | "source" | "workflows">> = {},
) {
  const file = (path: string, text = page) => ({ path, bytes: Buffer.from(text) });
  return sealBuild({
    config,
    mainModule: "index.js",
    modules: [file("index.js", pages(page))],
    assets: [file(`assets/${page}-Xb6x2vDt.js`, `console.log("${page}")`)],
    source: [
      ...["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
        (path) => file(path),
      ),
      ...(extra.source ?? []),
    ],
    ...(extra.workflows && { workflows: extra.workflows }),
    ...(extra.settings && { settings: extra.settings }),
  });
}

/** Forms as a build declares it, with one form named "walk". */
export const forms = (options: { notify?: string; webhook?: string; more?: string[] } = {}) => {
  const { more = [], ...destinations } = options;
  const form = { controls: ["text"], required: {}, initialQuestions: [] };
  return {
    id: "forms",
    runtime: "@pakshi/forms-runtime",
    options: {
      definitions: Object.fromEntries(["walk", ...more].map((name) => [name, form])),
      ...destinations,
    },
  };
};

/** Content as a build declares it. */
export const calendar = (collections: Schema.JsonObject, locales = ["en"]) => ({
  id: "content",
  runtime: "@pakshi/content-runtime",
  options: { defaultLocale: "en", locales, collections },
});

export const media = { id: "media", runtime: "@pakshi/media-runtime", options: {} };

export const email = { id: "email", runtime: "@pakshi/email-runtime", options: {} };
/** For a site whose visitors sign in. */
export const members = {
  modules: [{ id: "auth", runtime: "@pakshi/auth-runtime", options: {} }, email],
};

/** The Data module as a build declares it. */
export function records(
  collections: Record<
    string,
    {
      label?: string;
      fields: Record<string, { type: string; key?: string }>;
      unique?: readonly (readonly string[])[];
    }
  >,
) {
  return {
    id: "data",
    runtime: "@pakshi/data-runtime",
    options: { collections, published: [] },
  };
}

/** Writes a module that someone outside Pakshi maintains into the project. */
export function writeSeats(option = "capacity", migrations = 1) {
  writeFileSync(
    "seats.ts",
    `import { defineModule, operation, staffOperation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "seats",
  options: Schema.Struct({ ${option}: Schema.Int }),
  permissions: { manage: { label: "Manage seats" } },
  migrations: ${JSON.stringify(
    Array.from({ length: migrations }, (_, step) => [
      `CREATE TABLE seats_step_${step} (id TEXT PRIMARY KEY) STRICT`,
    ]),
  )},
  make: ({ ${option} }) => Effect.succeed({
    site: { free: operation(Schema.Null, Schema.Int, () => Effect.succeed(${option})) },
    staff: {
      total: staffOperation({
        permission: "manage",
        input: Schema.Null,
        output: Schema.Int,
        run: () => Effect.succeed(${option}),
      }),
    },
  }),
});`,
  );
}

export const seats = (capacity: number) => ({
  id: "seats",
  runtime: "./seats.ts",
  options: { capacity },
});

/** A module that shows the address it would put in an email. */
export function writeAddress() {
  writeFileSync(
    "address.ts",
    `import { defineModule, Environment, staffOperation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "address",
  options: Schema.Struct({}),
  permissions: { read: { label: "Read" } },
  make: Effect.fnUntraced(function* () {
    const { siteOrigin } = yield* Environment;
    const show = staffOperation({
      permission: "read",
      input: Schema.Null,
      output: Schema.String,
      run: () => Effect.succeed(siteOrigin),
    });
    return { staff: { show } };
  }),
});`,
  );
}

export const address = { id: "address", runtime: "./address.ts", options: {} };

/** A module with one setting, PAKSHI_VAULT_TOKEN. It asks the operator to renew "key-expired". */
export function writeVault() {
  writeFileSync(
    "vault.ts",
    `import { defineModule, Environment, operation, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
const Token = Schema.String.check(Schema.isPattern(/^key-/u));
export default defineModule({
  name: "vault",
  options: Schema.Struct({}),
  make: Effect.fnUntraced(function* () {
    const { mode } = yield* Environment;
    const token = mode === "simulated"
      ? "test"
      : yield* (yield* Secrets).get("TOKEN", Token, "a token that starts with key-");
    const renew = { for: "operator", message: "Renew PAKSHI_VAULT_TOKEN." };
    return {
      site: { read: operation(Schema.Null, Schema.String, () => Effect.succeed(token)) },
      health: Effect.succeed(token === "key-expired" ? [renew] : []),
    };
  }),
});`,
  );
}

export const vault = { id: "vault", runtime: "./vault.ts", options: {} };

/**
 * Runs `work` in place of the first request to this path, or a later one, and passes on what it
 * returns. If it fails, the client only sees a lost request and sends another, so await the
 * returned function.
 */
export function instead(
  context: TestContext,
  path: string,
  work: (send: () => Promise<Response>) => Promise<Response>,
  skipped = 0,
) {
  const send = globalThis.fetch;
  let left = skipped;
  let answer: Promise<Response> | undefined;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (answer || pathname !== path || left-- > 0) return send(input, init);
    answer = work(() => send(input, init));
    return answer;
  }) satisfies typeof fetch);
  return async () => {
    assert.ok(answer, `Nothing sent a request to ${path}.`);
    await answer;
  };
}

/** Waits for a deployment and says how it ended. */
export const outcome = (deployment: Promise<unknown>) =>
  deployment.then(() => "The deployment finished.", String);

/** What the lease looks like after a deployment has slept for more than a minute. */
export const expireLease =
  "UPDATE alchemy SET body = json_set(body, '$.expiresAt', 1) WHERE key LIKE '%__lease__.json'";

/** Has these hostnames answer, as Cloudflare would once they have a certificate. */
export function answer(context: TestContext, hostnames: readonly string[]) {
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    return hostnames.includes(hostname) ? new Response("ready") : send(input, init);
  }) satisfies typeof fetch);
}

const readRun = Schema.decodeUnknownSync(
  Schema.Struct({ status: Schema.String, output: Schema.optionalKey(Schema.Json) }),
);
const readContent = Schema.decodeUnknownSync(StaffConfig);
const readStatus = Schema.decodeUnknownSync(Schema.Struct({ status: Schema.String }));
const readRows = Schema.decodeUnknownSync(Schema.Array(Schema.Json));

type Hosting = "standalone" | "routed";

/** Runs a test on a host that replaces its Workers, and on one that switches a route. */
export async function onEachHost(
  name: string,
  run: (context: TestContext, open: typeof account, hosting: Hosting) => Promise<void>,
) {
  for (const hosting of ["standalone", "routed"] as const)
    await test(`${name} (${hosting})`, (context) =>
      run(context, (inner) => account(inner, hosting), hosting));
}

/** Real Workers, D1 and R2 on this machine. Only the account's API is replaced. */
export async function account(context: TestContext, hosting: Hosting = "standalone") {
  const directory = mkdtempDisposableSync(join(tmpdir(), "standalone-"));
  const original = process.cwd();
  process.chdir(directory.path);
  const routed = hosting === "routed" ? await routedAccount() : undefined;
  const site = routed?.site ?? "http://localhost:" + (await freePort());
  const staff = routed?.staff ?? "http://localhost:" + (await freePort());
  const path = join(directory.path, "deploy.sqlite");
  let database: DatabaseSync | undefined;
  // The Workers keep running between deployments, as they do on Cloudflare.
  const scope = Scope.makeUnsafe();
  context.after(async () => {
    // Alchemy keeps its local queues for the life of the process, so the next site would share them.
    if (database) await destroy(target, open);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    routed?.close();
    process.chdir(original);
    directory.remove();
  });
  const stack = Alchemy.Stack(
    target.name,
    { providers: Cloudflare.providers(), state: inMemoryState() },
    Effect.void,
  );
  const providers = await buildProviders(stack).pipe(
    Effect.provideService(Alchemy.AlchemyContext, {
      dotAlchemy: join(directory.path, "alchemy"),
      adopt: false,
      dev: true,
    }),
    Effect.provide(Alchemist.layer()),
    Effect.provideService(Scope.Scope, scope),
    Effect.runPromise,
  );
  const hostnames = new Set<string>();
  /** The file that holds this site's D1 database. */
  function openLocalDatabase(id: string) {
    const files = globSync(join(directory.path, "alchemy/local/**/*.sqlite"));
    for (const file of files) {
      // The running Worker writes to it too.
      const db = new DatabaseSync(file, { timeout: 5000 });
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'runtime_releases'").get())
        return db;
      db.close();
    }
    throw new Error(`The site has no database ${id}. Found ${files.join(", ")}.`);
  }
  const workerExists = (worker: string) =>
    fetch(worker === target.name ? site : staff).then(
      () => true,
      () => false,
    );
  const open: OpenHost = async () => ({
    ...(routed
      ? routed.workers()
      : {
          ...standaloneWorkers({ name: target.name, site, staff, local: true, workerExists }),
          async siteRelease() {
            const answer = await fetch(site + "/release");
            return answer.ok ? answer.text() : undefined;
          },
        }),
    providers: Layer.succeed(
      Cloudflare.Providers,
      Context.getUnsafe(providers, Cloudflare.Providers),
    ),
    auth: { accountId: target.accountId, token: "token" },
    site,
    staff,
    local: true,
    async openDatabase(create) {
      if (!database && !create) return;
      const db = (database ??= new DatabaseSync(path));
      return async (sql, ...params) => {
        if (params.length || /^\s*SELECT/u.test(sql))
          return readRows(
            db
              .prepare(sql)
              .all(...params)
              .map((row) => ({ ...row })),
          );
        db.exec(sql);
        return [];
      };
    },
    async deleteDatabase() {
      database?.close();
      rmSync(path);
      database = undefined;
    },
    query:
      (id) =>
      async (sql, ...params) => {
        using db = openLocalDatabase(id);
        return readRows(
          db
            .prepare(sql)
            .all(...params)
            .map((row) => ({ ...row })),
        );
      },
    connect: async () => (path, init) => fetch(new URL(path, staff), init),
    hostnames: {
      list: async () => [...hostnames],
      async attach(hostname) {
        hostnames.add(hostname);
      },
      async detach(hostname) {
        hostnames.delete(hostname);
      },
      published: async (hostname) => hostnames.has(hostname),
    },
    async readObject(key) {
      return readFileSync(join(directory.path, "objects", key));
    },
    async writeObject(key, bytes) {
      const file = join(directory.path, "objects", key);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    },
  });
  async function staffApi(
    path: string,
    init: { method?: string; body?: string; headers?: Record<string, string> } = {},
  ) {
    const header = readFileSync(
      join(directory.path, ".pakshi/deployments", target.accountId, target.name, "staff.header"),
      "utf8",
    );
    const [name = "", value = ""] = header.split(": ");
    return fetch(new URL(path, staff), { ...init, headers: { [name]: value, ...init.headers } });
  }
  return {
    open,
    site,
    staff,
    staffApi,
    /** Runs a staff operation of one module. */
    operate: (path: string, input: Schema.Json = null) =>
      staffApi("/api/" + path, { method: "POST", body: JSON.stringify(input) }),
    /** Saves a new entry with the fields that Studio shows now. */
    write: async (collection: string, data: Schema.JsonObject) => {
      const operate = (path: string, input: Schema.Json) =>
        staffApi("/api/content/" + path, { method: "POST", body: JSON.stringify(input) });
      const { collections } = readContent(await (await operate("config", null)).json());
      const fieldsVersion = collections[collection]?.fieldsVersion ?? "";
      const entry = { collection, fieldsVersion, locale: "en", data };
      const { status } = readStatus(await (await operate("save", entry)).json());
      assert.equal(status, "saved");
    },
    /** Has the live page call one operation of a module. */
    call: async (path: string, headers: Record<string, string> = {}, input: Schema.Json = null) =>
      (
        await fetch(new URL("/call/" + path, site), {
          method: "POST",
          headers,
          body: JSON.stringify(input),
        })
      ).json(),
    /** Waits for a workflow run and returns its output. */
    expectRun: async (id: string) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const run = readRun(await (await staffApi("/workflows/" + id)).json());
        if (run.status === "complete") return run.output;
        await sleep(100);
      }
      throw new Error("The workflow run did not finish.");
    },
    page: async (path = "/") => (await fetch(new URL(path, site))).text(),
    publish: (
      build: ReleaseBuild,
      settings: OperatorSettings | "simulated" = "simulated",
      host = open,
    ) =>
      deploy(
        settings === "simulated"
          ? { ...bundle, mode: "simulated", settings: {}, build }
          : { ...bundle, mode: "production", settings, build },
        host,
      ),
  };
}

/** Makes the Runtime refuse one kind of request until the returned function runs. */
export function refuse(context: TestContext, path: string, times = Infinity) {
  const send = globalThis.fetch;
  let left = times;
  const refusal = context.mock.method(globalThis, "fetch", (async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname !== path || left-- <= 0) return send(input, init);
    return new Response("Refused by the test.", { status: 409 });
  }) satisfies typeof fetch);
  return () => refusal.mock.restore();
}

/** A host whose connection drops at one step of a deployment. */
export function interrupted(open: OpenHost, step: "before the switch" | "after the switch") {
  return async (site: typeof target) => {
    const host = await open(site);
    const lost = async () => {
      throw new Error("Connection lost");
    };
    if (step === "before the switch") return { ...host, writeObject: lost };
    return {
      ...host,
      async openDatabase(create: boolean) {
        const query = await host.openDatabase(create);
        return (
          query &&
          ((sql: string, ...params: string[]) =>
            params[0] === "live" ? lost() : query(sql, ...params))
        );
      },
    };
  };
}
