import { createHash, createHmac, randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempDisposableSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { bundle, target } from "@repo/cloudflare-account";
import { createBackup, staffQuery } from "@repo/recovery-kit";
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
  /** The ID of the site's D1 database, until it is deleted. */
  let data: string | undefined;
  /** Opens a D1 database. The running Worker writes to the same file, which has the hash of its ID as its name. */
  function openLocalDatabase(id: string) {
    data = id;
    const folder = "cloudflare-runtime-D1DatabaseObject";
    const key = createHash("sha256").update(folder).digest();
    const hash = (value: string | Buffer) =>
      createHmac("sha256", key).update(value).digest().subarray(0, 16);
    const name = Buffer.concat([hash(id), hash(hash(id))]).toString("hex");
    const file = join(directory.path, "alchemy/local/d1", folder, name + ".sqlite");
    return new DatabaseSync(file, { timeout: 5000 });
  }
  const queryData =
    (id: string) =>
    async (sql: string, ...params: string[]) => {
      using db = openLocalDatabase(id);
      return readRows(
        db
          .prepare(sql)
          .all(...params)
          .map((row) => ({ ...row })),
      );
    };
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
      data = undefined;
    },
    query: queryData,
    undelete: (databaseId) => `Undelete ${databaseId}.`,
    findStorage: async () =>
      data === undefined ? undefined : { databaseId: data, filesBucketName: "files" },
    store: ({ databaseId }) => ({
      query: queryData(databaseId),
      async importSql(file) {
        using db = openLocalDatabase(databaseId);
        const sql = readFileSync(file, "utf8");
        // D1 has this limit.
        for (const statement of sql.split(";\n"))
          if (Buffer.byteLength(statement) > 100_000) throw new Error("Statement too long.");
        db.exec(sql);
      },
      listFiles: async () => [],
      async writeFile(key) {
        throw new Error(`This host has no bucket for ${key}.`);
      },
    }),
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
    /** Loses the site's data, as if someone deleted its database in the dashboard. */
    loseData() {
      data = undefined;
    },
    /** Saves the data and this build as `pakshi backup` does. */
    async backUp(archive: string, build: ReleaseBuild, mode: "production" | "simulated") {
      if (!data) throw new Error("The site has no data.");
      using db = openLocalDatabase(data);
      const tables = db
        .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table'")
        .all()
        .map(({ name, sql }) => ({ name: String(name), sql: String(sql) }));
      const quote = db.prepare("SELECT quote(?) AS value");
      return await createBackup({
        directory: archive,
        identity: {
          host: "standalone",
          project: target.name,
          databaseId: data,
          runtimeVersion: "local",
          deployment: 1,
        },
        mode,
        build,
        source: {
          moduleTables: async () => tables.map(({ name }) => name),
          staff: async () => JSON.parse(String(db.prepare(staffQuery).get()?.staff)),
          async exportDatabase(selected) {
            const lines = tables
              .filter(({ name }) => selected.includes(name))
              .flatMap(({ name, sql }) => [
                sql,
                ...db
                  .prepare(`SELECT * FROM "${name}"`)
                  .all()
                  .map((row) => Object.values(row).map((value) => quote.get(value)?.value))
                  .map((values) => `INSERT INTO "${name}" VALUES (${values.join(",")})`),
              ]);
            return { bookmark: "saved", sql: new Blob([lines.join(";\n") + ";\n"]).stream() };
          },
          listFiles: async () => [],
          readFile: async () => null,
        },
      });
    },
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
