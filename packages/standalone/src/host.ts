import { setTimeout as sleep } from "node:timers/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { askSite, uploads, type Host, type Query, type Target } from "@repo/deploy";
import { workerDomains } from "@repo/hostnames";
import { cloudflareToken } from "@repo/provision";
import {
  cloudflare,
  CloudflareError,
  getSubdomain,
  json,
  type CloudflareAuth,
} from "@repo/publish-worker";
import * as Schema from "effect/Schema";

import { buildsBucket, placeholderScript, runtimeName, standaloneWorkers } from "./workers.ts";

/** What standalone's other commands need beside a release. */
export interface StandaloneHost extends Host {
  readonly auth: CloudflareAuth;
  deleteDatabase(): Promise<void>;
  readonly hostnames: Pick<
    ReturnType<typeof workerDomains>,
    "list" | "attach" | "detach" | "published"
  >;
}
export type OpenHost = (target: Target) => Promise<StandaloneHost>;

const database = Schema.Struct({ uuid: Schema.NonEmptyString, name: Schema.NonEmptyString });
const readDatabase = Schema.decodeUnknownSync(database);
const readDatabases = Schema.decodeUnknownSync(Schema.Array(database));
const readResults = Schema.decodeUnknownSync(
  Schema.NonEmptyArray(Schema.Struct({ results: Schema.Array(Schema.Json) })),
);
const readBindings = Schema.decodeUnknownSync(
  Schema.Struct({
    bindings: Schema.Array(
      Schema.Struct({ name: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
);
const readVersion = Schema.decodeUnknownSync(
  Schema.Struct({
    resources: Schema.Struct({
      bindings: Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String })),
    }),
  }),
);
const readDeployments = Schema.decodeUnknownSync(
  Schema.Struct({
    deployments: Schema.Array(
      Schema.Struct({
        versions: Schema.Array(
          Schema.Struct({ version_id: Schema.NonEmptyString, percentage: Schema.Finite }),
        ),
      }),
    ),
  }),
);
const existingDatabase = 7502;

const deadline = 60_000;

/**
 * Waits until the site's own calls reach the new Runtime. They change over a little later than
 * the Runtime's public address, and a new Site Worker must not call the old Runtime.
 */
async function reachThroughSite(site: string, runtime: string) {
  const started = Date.now();
  let reached = 0;
  let answered = false;
  while (Date.now() - started < deadline) {
    const answer = await askSite(site);
    answered ||= answer !== undefined;
    reached = answer?.runtime === runtime ? reached + 1 : 0;
    if (reached === 5) return;
    // A site that cannot answer at all must still accept the deployment that repairs it.
    if (!answered && Date.now() - started > deadline / 4) return;
    await sleep(250);
  }
  throw new Error(
    "The live site still reaches the previous Runtime, so its pages were not replaced. The live release keeps working. Run the command again.",
  );
}

export async function cloudflareHost({ accountId, name }: Target): Promise<StandaloneHost> {
  const auth = { accountId, token: await cloudflareToken(accountId) };
  const subdomain = await getSubdomain(auth);
  const databaseName = name + "-deploy";
  const objects = `/r2/buckets/${buildsBucket(name)}/objects/`;

  const runtime = `/workers/scripts/${runtimeName(name)}/deployments`;
  /**
   * A busy database answers 429, and D1 answers a few requests with a passing server error,
   * sometimes after it did what they ask. So every request sent this way must be safe to repeat.
   */
  let deleted = false;
  async function database(path: string, init?: RequestInit) {
    for (const seconds of [1, 2, 4, 8, 16]) {
      try {
        return await cloudflare(auth, "/d1/database" + path, init);
      } catch (error) {
        // Alchemy still releases its lease in the deleted database, and ignores the failure.
        if (deleted || !(error instanceof CloudflareError)) throw error;
        if (error.status !== 429 && error.status < 500) throw error;
        console.error(`${error.message} Asking the database again in ${seconds} s.`);
        await sleep(seconds * 1000);
      }
    }
    return cloudflare(auth, "/d1/database" + path, init);
  }
  const query =
    (id: string): Query =>
    async (sql, ...params) => {
      const [result] = readResults(
        await database(`/${id}/query`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql, params }),
        }),
      );
      return result.results;
    };

  async function workerSettings(worker: string) {
    try {
      return readBindings(await cloudflare(auth, `/workers/scripts/${worker}/settings`));
    } catch (error) {
      if (error instanceof CloudflareError && error.status === 404) return;
      throw error;
    }
  }

  async function liveVersion() {
    const { deployments } = readDeployments(await cloudflare(auth, runtime));
    return deployments[0]?.versions.toSorted((a, b) => b.percentage - a.percentage)[0]?.version_id;
  }

  async function deployVersions(...versions: { version_id: string; percentage: number }[]) {
    await cloudflare(auth, runtime, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategy: "percentage", versions }),
    });
  }

  async function findDatabase() {
    const found = readDatabases(await database("?name=" + encodeURIComponent(databaseName)));
    return found.find((entry) => entry.name === databaseName);
  }

  async function createDatabase() {
    try {
      return readDatabase(
        await database("", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: databaseName }),
        }),
      );
    } catch (error) {
      // Another checkout or a lost answer can create the database after this one looked for it.
      if (error instanceof CloudflareError && error.codes.includes(existingDatabase))
        return findDatabase();
      throw error;
    }
  }

  const site = `https://${name}.${subdomain}.workers.dev`;
  const staff = `https://${runtimeName(name)}.${subdomain}.workers.dev`;
  const workerExists = async (worker: string) => (await workerSettings(worker)) !== undefined;

  return {
    ...standaloneWorkers({ name, site, staff, workerExists }),
    auth,
    providers: Cloudflare.providers(),
    site,
    staff,
    async openDatabase(create) {
      const found = (await findDatabase()) ?? (create ? await createDatabase() : undefined);
      return found && query(found.uuid);
    },
    async deleteDatabase() {
      const found = await findDatabase();
      if (!found) return;
      try {
        await database("/" + found.uuid, { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof CloudflareError) || error.status !== 404) throw error;
      }
      deleted = true;
    },
    query,
    async siteRelease() {
      const settings = await workerSettings(name);
      return settings?.bindings.find((binding) => binding.name === "PAKSHI_RELEASE")?.text;
    },
    runtimeOnly: {
      async list() {
        if (!(await workerExists(runtimeName(name)))) return [];
        const version = await liveVersion();
        const { resources } = readVersion(
          await cloudflare(auth, `/workers/scripts/${runtimeName(name)}/versions/${version}`),
        );
        return resources.bindings
          .filter(({ name, type }) => type === "secret_text" && name.startsWith("PAKSHI_"))
          .map(({ name }) => name);
      },
      /**
       * An upload can only inherit from the newest version, which may hold a key that was refused.
       * So this makes a version that has the live one's keys and the given ones, and no traffic.
       */
      async stage(given, kept) {
        if (!Object.keys(given).length && !kept.length) return;
        const version_id = await liveVersion();
        await cloudflare(
          auth,
          `/workers/workers/${runtimeName(name)}/versions`,
          json("POST", {
            main_module: "settings.js",
            compatibility_date: uploads.compatibility.date,
            modules: [
              {
                name: "settings.js",
                content_type: "application/javascript+module",
                content_base64: Buffer.from(placeholderScript).toString("base64"),
              },
            ],
            bindings: [
              ...Object.entries(given).map(([name, text]) => ({ type: "secret_text", name, text })),
              ...kept.map((name) => ({
                type: "inherit",
                name,
                version_id: version_id ?? "latest",
              })),
            ],
          }),
        );
      },
    },
    // A version without traffic answers the requests that name it, while visitors, jobs and staff
    // stay on the live one.
    async connect(version) {
      const live = version && (await liveVersion());
      if (live && live !== version)
        await deployVersions(
          { version_id: version, percentage: 0 },
          { version_id: live, percentage: 100 },
        );
      return (path, { headers, ...init }) => {
        const sent = new Headers(headers);
        if (version)
          sent.set("Cloudflare-Workers-Version-Overrides", `${runtimeName(name)}="${version}"`);
        return fetch(new URL(path, staff), { ...init, headers: sent });
      };
    },
    async takeOver(version, live) {
      if ((await liveVersion()) !== version)
        await deployVersions({ version_id: version, percentage: 100 });
      if (live) await reachThroughSite(site, version);
    },
    hostnames: workerDomains(auth, name),
    async readObject(key) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}${objects}${key}`,
        { headers: { Authorization: `Bearer ${auth.token}` }, redirect: "error" },
      );
      if (!response.ok) throw new Error(`Could not read ${key} from R2 (HTTP ${response.status}).`);
      return response.bytes();
    },
    async writeObject(key, bytes) {
      await cloudflare(auth, objects + key, {
        method: "PUT",
        body: new Blob([Buffer.from(bytes)]),
      });
    },
  };
}
