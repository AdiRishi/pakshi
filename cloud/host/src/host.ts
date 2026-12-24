import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { ControlError, type createControl } from "@repo/cloud-client";
import {
  bucketObjects,
  originOf,
  readSettings,
  sealing,
  secrets,
  siteDatabases,
  type Host,
  type HostnameHost,
  type OperatorSettings,
} from "@repo/deploy";
import {
  ownZone,
  pairSchema,
  projectSecret,
  releaseKey,
  siteHostname,
  siteId,
  workerName,
} from "@repo/domains";
import { customerDomains } from "@repo/hostnames";
import { jobConsumers, jobQueues } from "@repo/provision";
import type { CloudflareAuth } from "@repo/publish-worker";
import { workflowCodeKey, workflowCodePrefix, workflowRevisions } from "@repo/workflow-protocol";
import * as Output from "alchemy/Output";
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What every project of one Pakshi Cloud shares. */
export interface Installation {
  /** Starts the name of everything it owns. */
  readonly name: string;
  readonly auth: CloudflareAuth;
  /** Where the projects are, such as `*.sites.example`. */
  readonly address: string;
  /** The address of the control Worker. */
  readonly url: string;
  readonly control: ReturnType<typeof createControl>;
  /** Every project's own secrets come from this one. */
  readonly projectKey: Redacted.Redacted<string>;
  readonly releases: string;
  readonly workflowCode: string;
  readonly sites: string;
  readonly runtimes: string;
  readonly gateway: string;
  readonly workflowHost: string;
  /** Runs the jobs of every project and receives their webhooks. */
  readonly background: { readonly worker: string; readonly url: string };
}

/** What the other commands need beside a release. */
export interface CloudHost extends HostnameHost {
  /** Deletes the project's builds and workflow code from the buckets that all projects share. */
  deleteSharedFiles(): Promise<void>;
  /** Whether the site only simulates email, webhooks and checkout. */
  mode(): Promise<"production" | "simulated" | undefined>;
}

const rows = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ value: Schema.String })));
const decodeSettings = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

/**
 * A project on Pakshi Cloud. Cloudflare keeps no versions of a Worker in a dispatch namespace, so
 * each deployment uploads a pair with new names. One route says which pair people reach.
 */
export function cloudHost(cloud: Installation, project: string): CloudHost {
  const { auth, control } = cloud;
  const key = Redacted.value(cloud.projectKey);
  const environment = siteId(cloud.name, project);
  const site = siteHostname(cloud.address, project);
  const staff = `${cloud.url}/projects/${project}/staff`;
  // The old pair has to stay until visitors have the new one, so Alchemy must see two others.
  const attempt = randomBytes(6).toString("hex");
  const runtimeName = workerName(project, "runtime", attempt);
  const siteName = workerName(project, "site", attempt);
  const databases = siteDatabases(auth, environment);
  const encryption = passphraseEncryption({
    passphrase: Redacted.make(projectSecret(key, "record", project)),
  });
  const domains = customerDomains(auth, {
    site,
    proof: (hostname) =>
      createHmac("sha256", projectSecret(key, "domains", project))
        .update(hostname)
        .digest("hex"),
    claim: (hostname) => control.claimDomain(project, hostname),
    release: (hostname) => control.releaseDomain(project, hostname),
  });
  const liveRoute = async () => (await control.current(project)).route;
  /** The settings that only the next Runtime will have. */
  let staged: OperatorSettings = {};

  const releases = bucketObjects(auth, cloud.releases);
  const workflowCode = bucketObjects(auth, cloud.workflowCode);
  /** The workflow host reads its code from a bucket of its own. */
  function object(key: string) {
    const [kind, revision] = key.split("/");
    return kind === "workflows" && revision
      ? { bucket: workflowCode, key: workflowCodeKey({ environment, revision }) }
      : { bucket: releases, key: releaseKey(project, key) };
  }

  /**
   * A Runtime with a new name inherits nothing, so the database keeps the Runtime-only settings of
   * each Runtime under its name, sealed. A refused setting goes with the Runtime that got it.
   */
  async function runtimeSettings() {
    const query = await databases.openDatabase(false);
    if (!query) throw new Error(`There is no deployment record of ${project}.`);
    await query(
      "CREATE TABLE IF NOT EXISTS runtime_settings (runtime TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    const { seal, open } = await Effect.runPromise(
      Effect.provide(sealing(environment), encryption),
    );
    const live = (await liveRoute())?.runtime ?? "";
    return {
      async held() {
        const [saved] = rows(
          await query("SELECT value FROM runtime_settings WHERE runtime = ?", live),
        );
        return saved ? decodeSettings(await open(saved.value)) : {};
      },
      async save(settings: OperatorSettings) {
        await query(
          "INSERT INTO runtime_settings VALUES (?1, ?2) ON CONFLICT DO UPDATE SET value = ?2",
          runtimeName,
          await seal(JSON.stringify(settings)),
        );
        await query("DELETE FROM runtime_settings WHERE runtime NOT IN (?, ?)", live, runtimeName);
      },
    };
  }

  const runtimeWorker: Host["runtimeWorker"] = Effect.fnUntraced(function* (
    { workflows, deployment, revision },
    props,
  ) {
    const queues = yield* jobQueues(environment);
    // Cloudflare only delivers a queue to a Worker outside a dispatch namespace.
    yield* jobConsumers(queues, cloud.background.worker);
    const worker = yield* Cloudflare.Worker("Runtime-" + attempt, {
      ...props,
      name: runtimeName,
      namespace: cloud.runtimes,
      tags: [environment],
      workersDev: false,
      env: {
        ...props.env,
        ...secrets(staged),
        JOBS: queues.jobs,
        STAFF_ORIGIN: new URL(cloud.url).origin,
        PAKSHI_VERSION: { id: runtimeName },
        WORKFLOW_REVISIONS: workflowRevisions(workflows.pins),
      },
    });
    yield* worker.bind("Shared", {
      bindings: [
        {
          type: "service",
          name: "WORKFLOW_HOST",
          service: cloud.workflowHost,
          props: { environment, project },
        },
      ],
    });
    return {
      id: Output.map(worker.workerId, () => runtimeName),
      site: Effect.fnUntraced(function* ({ release, worker: siteProps }) {
        const site = yield* Cloudflare.Worker("Site-" + attempt, {
          ...siteProps,
          name: siteName,
          namespace: cloud.sites,
          tags: [environment],
          workersDev: false,
        });
        yield* site.bind("Gateway", {
          bindings: [
            {
              type: "service",
              name: "PAKSHI",
              service: cloud.gateway,
              props: {
                runtime: runtimeName,
                site: siteName,
                release,
                schema: revision,
                deployment,
              },
            },
          ],
        });
        return { id: Output.map(site.workerId, () => siteName) };
      }),
    };
  });

  return {
    ...databases,
    async mode() {
      const query = await databases.openDatabase(false);
      if (!query) return undefined;
      const sealed = await Effect.runPromise(Effect.provide(sealing(environment), encryption));
      return (await readSettings(query, sealed))?.mode;
    },
    undelete(databaseId) {
      console.error(`The D1 database ${databaseId} of ${project} is deleted.`);
      return "Ask the operator of this Pakshi Cloud to do it today. They find its ID in the log of the release service.";
    },
    site: originOf(site),
    staff,
    publicUrl: `${cloud.background.url}/${project}/`,
    environment,
    providers: Cloudflare.providers(),
    encryption,
    staffToken: Redacted.make(projectSecret(key, "runtime", project)),
    readObject(name) {
      const { bucket, key } = object(name);
      return bucket.readObject(key);
    },
    writeObject(name, bytes) {
      const { bucket, key } = object(name);
      return bucket.writeObject(key, bytes);
    },
    async deleteSharedFiles() {
      await releases.deleteObjects(releaseKey(project, ""));
      await workflowCode.deleteObjects(workflowCodePrefix(environment));
    },
    hostnames: {
      list: () => control.domains(project),
      ...domains,
      async attach(hostname) {
        if (!ownZone(cloud.address))
          throw new Error(
            "This Pakshi Cloud can't connect domains, because it shares its zone with other sites.",
          );
        return domains.attach(hostname);
      },
    },
    async siteRelease() {
      const route = await liveRoute();
      return route ? `${route.buildId}:${route.deployment}` : undefined;
    },
    runtimeWorker,
    runtimeOnly: {
      list: async () => Object.keys(await (await runtimeSettings()).held()),
      async stage(given, kept) {
        const settings = await runtimeSettings();
        const held = Object.entries(await settings.held());
        staged = { ...Object.fromEntries(held.filter(([name]) => kept.includes(name))), ...given };
        await settings.save(staged);
      },
    },
    // Only another Worker can reach one in a namespace.
    connect:
      async (runtime = runtimeName) =>
      (path, init) =>
        control.runtime(project, { name: runtime, path }, init),
    async switchTo(next, hold) {
      const pair = pairSchema.parse(next);
      for (let tries = 1; ; tries++) {
        await hold();
        try {
          await control.switchTo(project, pair);
          return;
        } catch (error) {
          // The new Workers take time to reach every location. Repeating the same switch is safe.
          if (tries === 60 || (error instanceof ControlError && error.status < 500)) throw error;
          await sleep(1000);
        }
      }
    },
  };
}
