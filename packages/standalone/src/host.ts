import { setTimeout as sleep } from "node:timers/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  askSite,
  bucketObjects,
  siteDatabases,
  uploads,
  type HostnameHost,
  type Storage,
  type Target,
} from "@repo/deploy";
import { workerDomains } from "@repo/hostnames";
import { cloudflareToken } from "@repo/provision";
import {
  cloudflare,
  CloudflareError,
  getSubdomain,
  json,
  type CloudflareAuth,
} from "@repo/publish-worker";
import { cloudflareStore, type LiveStore } from "@repo/recovery-kit";
import * as Schema from "effect/Schema";

import { buildsBucket, placeholderScript, runtimeName, standaloneWorkers } from "./workers.ts";

/** What standalone's other commands need beside a release. */
export interface StandaloneHost extends HostnameHost {
  readonly auth: CloudflareAuth;
  /** Where a backup goes. */
  store(storage: Storage): LiveStore;
}
export type OpenHost = (target: Target) => Promise<StandaloneHost>;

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

  const runtime = `/workers/scripts/${runtimeName(name)}/deployments`;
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

  const site = `https://${name}.${subdomain}.workers.dev`;
  const staff = `https://${runtimeName(name)}.${subdomain}.workers.dev`;
  const workerExists = async (worker: string) => (await workerSettings(worker)) !== undefined;

  return {
    ...standaloneWorkers({ name, site, staff, workerExists }),
    ...siteDatabases(auth, name),
    ...bucketObjects(auth, buildsBucket(name)),
    auth,
    undelete: (databaseId) =>
      `Run pnpm exec cf d1 undelete ${databaseId} --force. See pnpm exec pakshi docs recover-a-site.`,
    store: (storage) => cloudflareStore({ ...auth, ...storage }),
    providers: Cloudflare.providers(),
    site,
    staff,
    publicUrl: staff + "/",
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
  };
}
