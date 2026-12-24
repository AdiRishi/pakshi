import { randomInt } from "node:crypto";
import { once } from "node:events";
import {
  globSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { bundle, target } from "@repo/cloudflare-account";
import type { ReleaseBuild } from "@repo/release-format";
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

/** Picks a port below the range that the system hands to other processes. */
export async function freePort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const server = createServer().listen(port, "localhost");
  try {
    await once(server, "listening");
  } catch {
    return freePort();
  }
  server.close();
  await once(server, "close");
  return port;
}

/** Has these hostnames show the site, as Cloudflare would once they have a certificate. */
export function answer(context: TestContext, site: string, hostnames: readonly string[]) {
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
    return send(hostnames.includes(hostname) ? new URL(pathname, site) : input, init);
  }) satisfies typeof fetch);
}

const readRun = Schema.decodeUnknownSync(
  Schema.Struct({ status: Schema.String, output: Schema.optionalKey(Schema.Json) }),
);
const readRows = Schema.decodeUnknownSync(Schema.Array(Schema.Json));

/** Real Workers, D1 and R2 on this machine. Only the account's API is replaced. */
export async function account(context: TestContext) {
  const directory = mkdtempDisposableSync(join(tmpdir(), "standalone-"));
  const original = process.cwd();
  process.chdir(directory.path);
  const site = "http://localhost:" + (await freePort());
  const staff = "http://localhost:" + (await freePort());
  const path = join(directory.path, "deploy.sqlite");
  let database: DatabaseSync | undefined;
  // The Workers keep running between deployments, as they do on Cloudflare.
  const scope = Scope.makeUnsafe();
  context.after(async () => {
    // Alchemy keeps its local queues for the life of the process, so the next site would share them.
    if (database) await destroy(target, open);
    await Effect.runPromise(Scope.close(scope, Exit.void));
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
  /** The Runtime-only settings of the live Runtime, and those of the next one. */
  let held: OperatorSettings = {};
  let staged: OperatorSettings = {};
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
    ...standaloneWorkers({
      name: target.name,
      site,
      staff,
      local: true,
      workerExists,
      bindSetting: (name) => ({ type: "secret_text", name, text: staged[name] ?? "" }),
    }),
    // A refused setting never gets this far.
    async switchTo() {
      held = staged;
    },
    async siteRelease() {
      const answer = await fetch(site + "/release");
      return answer.ok ? answer.text() : undefined;
    },
    providers: Layer.succeed(
      Cloudflare.Providers,
      Context.getUnsafe(providers, Cloudflare.Providers),
    ),
    auth: { accountId: target.accountId, token: "token" },
    site,
    staff,
    publicUrl: staff + "/",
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
    runtimeOnly: {
      list: async () => Object.keys(held),
      async stage(given, kept) {
        staged = {
          ...Object.fromEntries(kept.map((name) => [name, held[name] ?? ""])),
          ...given,
        };
      },
    },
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
          ? { ...bundle, simulated: true, settings: {}, build }
          : { ...bundle, simulated: false, settings, build },
        host,
      ),
  };
}

/** Makes the Runtime refuse one kind of request until the returned function runs. */
export function refuse(context: TestContext, path: string) {
  const send = globalThis.fetch;
  const refusal = context.mock.method(globalThis, "fetch", (async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname !== path) return send(input, init);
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
