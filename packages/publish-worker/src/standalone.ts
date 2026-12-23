import { Buffer } from "node:buffer";

import type { WorkflowRevision } from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";

import { cloudflare, type CloudflareAuth, CloudflareError, json, script } from "./api.ts";
import { isWorkflowBinding, workflowBindings } from "./workflows.ts";

const isSubdomain = Schema.is(Schema.Struct({ subdomain: Schema.NonEmptyString }));
const isWorker = Schema.is(Schema.Struct({ tags: Schema.Array(Schema.String) }));
const isVersion = Schema.is(Schema.Struct({ id: Schema.NonEmptyString }));
export const workerModule = "worker.mjs";
export const backfillLoader = { name: "BACKFILL_LOADER", type: "worker_loader" } as const;
const versionUuid = Schema.String.check(Schema.isUUID());
const hasVersionUuid = Schema.is(Schema.Struct({ id: versionUuid }));
const isRuntimeCode = Schema.is(
  Schema.Struct({
    id: versionUuid,
    main_module: Schema.Literal(workerModule),
    modules: Schema.Tuple([
      Schema.Struct({
        name: Schema.Literal(workerModule),
        content_base64: Schema.NonEmptyString.check(Schema.isBase64()),
      }),
    ]),
  }),
);
const isRuntimeVersion = Schema.is(
  Schema.Struct({
    id: versionUuid,
    bindings: Schema.Array(
      Schema.Struct({ name: Schema.NonEmptyString, type: Schema.NonEmptyString }),
    ),
  }),
);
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

export const compatibility = {
  compatibility_date: "2026-12-01",
  compatibility_flags: ["nodejs_compat"],
};

function versions(name: string) {
  return `/workers/workers/${encodeURIComponent(name)}/versions`;
}

export async function readRuntimeSource(auth: CloudflareAuth, name: string, versionId: string) {
  const result = await cloudflare(
    auth,
    `${versions(name)}/${encodeURIComponent(versionId)}?include=modules`,
  );
  if (!isRuntimeCode(result) || result.id !== versionId)
    throw new Error("Cannot verify the installed Runtime source.");
  return Buffer.from(result.modules[0].content_base64, "base64").toString("utf8");
}

export async function stageRuntimeUpgrade(
  auth: CloudflareAuth,
  {
    name,
    versionId,
    source,
    forms,
    hasContent,
    project,
    workflows,
  }: Activation & {
    source: string;
    forms: boolean;
    hasContent: boolean;
    project: string;
    workflows?: readonly WorkflowRevision[];
  },
) {
  const path = versions(name);
  const installed = await cloudflare(auth, `${path}/${encodeURIComponent(versionId)}`);
  if (
    !isRuntimeVersion(installed) ||
    installed.id !== versionId ||
    !installed.bindings.some(({ name, type }) => name === "STAFF_SECRET" && type === "secret_text")
  )
    throw new Error("Cannot inherit the installed Runtime bindings.");
  if (
    forms &&
    !installed.bindings.some((b) => b.name === "FORM_REPLAY_SECRET" && b.type === "secret_text")
  )
    throw new Error("Install the Forms replay secret before upgrading the Runtime.");
  // Multipart uploads can only inherit from the latest upload, which might never have gone live.
  const result = await cloudflare(
    auth,
    path + "?deploy=false",
    json("POST", {
      ...compatibility,
      main_module: workerModule,
      modules: [
        {
          name: workerModule,
          content_type: "application/javascript+module",
          content_base64: Buffer.from(source).toString("base64"),
        },
      ],
      bindings: [
        ...installed.bindings
          .filter(
            ({ name }) => name !== "PAKSHI_VERSION" && (!workflows || !isWorkflowBinding(name)),
          )
          .map(({ name }) => ({ name, type: "inherit", version_id: versionId })),
        ...(installed.bindings.some(({ name }) => name === "SITE")
          ? []
          : [{ name: "SITE", type: "service", service: project }]),
        ...(hasContent && !installed.bindings.some(({ name }) => name === backfillLoader.name)
          ? [backfillLoader]
          : []),
        { name: "PAKSHI_VERSION", type: "version_metadata" },
        ...(workflows ? workflowBindings(name, workflows) : []),
      ],
    }),
  );
  if (!hasVersionUuid(result) || result.id === versionId)
    throw new Error("Cloudflare did not return a new Runtime version.");
  return result.id;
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
