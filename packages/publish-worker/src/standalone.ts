import * as Schema from "effect/Schema";

import { cloudflare, type CloudflareAuth, CloudflareError, json, script } from "./api.ts";

const isSubdomain = Schema.is(Schema.Struct({ subdomain: Schema.NonEmptyString }));
const isWorker = Schema.is(Schema.Struct({ tags: Schema.Array(Schema.String) }));
const isVersion = Schema.is(Schema.Struct({ id: Schema.NonEmptyString }));
const isHistory = Schema.is(
  Schema.Struct({
    deployments: Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        versions: Schema.Array(
          Schema.Struct({ version_id: Schema.NonEmptyString, percentage: Schema.Finite }),
        ),
      }),
    ),
  }),
);

export async function getSubdomain(auth: CloudflareAuth) {
  const result = await cloudflare(auth, "/workers/subdomain");
  if (!isSubdomain(result)) throw new Error("Cloudflare did not return a workers.dev subdomain.");
  return result.subdomain;
}

async function ownedWorker(auth: CloudflareAuth, name: string, owner: string) {
  try {
    const result = await cloudflare(auth, `/workers/workers/${encodeURIComponent(name)}`);
    if (!isWorker(result) || !result.tags.includes(owner)) {
      throw new Error(`Worker ${name} does not belong to this deployment.`);
    }
    return true;
  } catch (error) {
    if (error instanceof CloudflareError && error.status === 404) return false;
    throw error;
  }
}

export async function activeDeployment(
  auth: CloudflareAuth,
  name: string,
  owner: string,
  history: "latest" | "only" = "latest",
) {
  if (!(await ownedWorker(auth, name, owner))) return null;
  const result = await cloudflare(auth, `${script({ name })}/deployments`).catch((error) => {
    // A newly created Worker can have versions before its first deployment.
    if (error instanceof CloudflareError && error.status === 404 && error.codes.includes(10007))
      return { deployments: [] };
    throw error;
  });
  if (!isHistory(result)) throw new Error("Invalid Cloudflare deployment history.");
  const [latest] = result.deployments;
  if (!latest) return null;
  if (history === "only" && result.deployments.length !== 1)
    throw new Error(`Worker ${name} has been redeployed outside this ledger.`);
  const [version] = latest.versions;
  if (latest.versions.length !== 1 || version?.percentage !== 100) {
    throw new Error(`Worker ${name} is not serving a single release.`);
  }
  return { id: latest.id, versionId: version.version_id };
}

export async function ensureWorker(auth: CloudflareAuth, name: string, owner: string) {
  if (await ownedWorker(auth, name, owner)) return;
  await cloudflare(
    auth,
    "/workers/workers",
    json("POST", {
      name,
      tags: [owner],
      logpush: false,
      observability: { enabled: false },
      subdomain: { enabled: false, previews_enabled: false },
    }),
  );
}

export async function stageVersion(auth: CloudflareAuth, name: string, body: FormData) {
  const result = await cloudflare(auth, `${script({ name })}/versions?bindings_inherit=strict`, {
    method: "POST",
    body,
  });
  if (!isVersion(result)) throw new Error("Cloudflare did not return a Worker version.");
  return result.id;
}

interface Activation {
  name: string;
  versionId: string;
}

export async function activateWorker(auth: CloudflareAuth, { name, versionId }: Activation) {
  await cloudflare(
    auth,
    `${script({ name })}/deployments`,
    json("POST", {
      strategy: "percentage",
      versions: [{ version_id: versionId, percentage: 100 }],
    }),
  );
}

interface WorkerTriggers {
  name: string;
  schedules?: readonly string[];
  workersDev?: boolean;
}

export async function configureWorker(
  auth: CloudflareAuth,
  { name, schedules, workersDev = true }: WorkerTriggers,
) {
  const path = script({ name });
  await cloudflare(
    auth,
    `${path}/subdomain`,
    json("POST", { enabled: workersDev, previews_enabled: false }),
  );
  if (schedules) {
    await cloudflare(
      auth,
      `${path}/schedules`,
      json(
        "PUT",
        schedules.map((cron) => ({ cron })),
      ),
    );
  }
}
