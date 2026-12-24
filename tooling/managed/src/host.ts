import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { controlConfigSchema, projectAccessSchema } from "@repo/cloud-client";
import { projectSchema, siteId } from "@repo/domains";
import {
  attachQueues,
  cloudflareToken,
  provisionControl,
  provisionDatabase,
  provisionQueues,
} from "@repo/provision";
import {
  activeDeployment,
  cloudflare,
  getSubdomain,
  uploadWorker,
  type CloudflareAuth,
} from "@repo/publish-worker";
import { build } from "esbuild";
import { z } from "zod";

import { installDispatch, workflowHostName } from "./dispatch.ts";

const settings = z.strictObject({
  accountId: z.string().regex(/^[0-9a-f]{32}$/u),
  name: projectSchema.max(20),
  projects: z
    .array(
      projectAccessSchema
        .extend({
          mode: z.enum(["production", "simulated"]),
        })
        .strict()
        .refine(
          (p) => p.environment !== "preview" || p.mode === "simulated",
          "Previews require simulated email.",
        ),
    )
    .min(1),
});

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function bundle(entry: string, external: readonly string[] = []) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../../../" + entry, import.meta.url))],
    platform: "neutral",
    mainFields: ["module", "main"],
    bundle: true,
    write: false,
    conditions: ["workerd", "worker", "import"],
    external: ["cloudflare:*", "node:*", ...external],
    format: "esm",
    target: "es2023",
  });
  const [file] = result.outputFiles;
  if (!file) throw new Error("Worker bundle missing");
  return file.text;
}

const provider = { cloudflareToken, getSubdomain, activeDeployment, cloudflare, provisionControl };

type Resources = Awaited<ReturnType<typeof provisionControl>>;
const deployedBindings = z.object({
  bindings: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      namespace: z.string().nullish(),
      bucket_name: z.string().nullish(),
    }),
  ),
});

/** Reads the names of the shared resources from the Workers that use them. */
async function installedControl(
  client: typeof provider,
  auth: CloudflareAuth,
  owner: string,
): Promise<Resources> {
  async function installed(worker: string) {
    const live = await client.activeDeployment(auth, worker, owner);
    if (!live) throw new Error(`No active ${worker} Worker. Run setup first.`);
    const { bindings } = deployedBindings.parse(
      await client.cloudflare(
        auth,
        `/workers/workers/${encodeURIComponent(worker)}/versions/${encodeURIComponent(live.versionId)}`,
      ),
    );
    return (name: string, type: "dispatch_namespace" | "r2_bucket") => {
      const matches = bindings.filter((binding) => binding.name === name);
      const [binding] = matches;
      const value = type === "r2_bucket" ? binding?.bucket_name : binding?.namespace;
      if (matches.length !== 1 || binding?.type !== type || !value)
        throw new Error(`Missing or invalid ${name} on ${worker}.`);
      return value;
    };
  }
  const [control, production, preview] = await Promise.all([
    installed(owner + "-api"),
    installed(workflowHostName(owner, "production")),
    installed(workflowHostName(owner, "preview")),
  ]);
  const namespaces = (stage: "PREVIEW" | "PRODUCTION") => ({
    sites: control(stage + "_SITES", "dispatch_namespace"),
    runtimes: control(stage + "_RUNTIMES", "dispatch_namespace"),
  });
  return {
    bucketName: control("RELEASES", "r2_bucket"),
    ticketBucketName: control("DRAFT_PREVIEWS", "r2_bucket"),
    workflowCode: {
      production: production("WORKFLOW_CODE", "r2_bucket"),
      preview: preview("WORKFLOW_CODE", "r2_bucket"),
    },
    production: namespaces("PRODUCTION"),
    preview: namespaces("PREVIEW"),
  };
}

export async function openHost(directory: string, action: string, client = provider) {
  const setup = action === "setup";
  const stateDirectory = resolve(directory);
  const config = settings.parse(
    JSON.parse(readFileSync(join(stateDirectory, "host.json"), "utf8")),
  );
  const { accountId, name } = config;
  const credentials = join(stateDirectory, "credentials");
  if (setup) mkdirSync(credentials, { recursive: true, mode: 0o700 });
  function secret(id: string) {
    const file = join(credentials, id);
    if (setup && !existsSync(file)) {
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    }
    return z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .parse(readFileSync(file, "utf8"));
  }

  const auth = { accountId, token: await client.cloudflareToken(accountId) };
  const host = name + "-" + secret("installation").slice(0, 8);
  const subdomain = await client.getSubdomain(auth);
  const suffix = "." + subdomain + ".workers.dev";
  const ids = new Set(
    config.projects.flatMap(({ owner, grants }) => [owner, ...grants.map((g) => g.operator)]),
  );
  const control = controlConfigSchema.parse({
    operators: Array.from(ids, (id) => ({ id, tokenHash: hash(secret("operator-" + id)) })),
    projects: config.projects.map(({ project, environment, owner, grants, expiresAt }) => ({
      project,
      environment,
      owner,
      grants,
      expiresAt,
      accessDigest: hash(secret("access-" + project)),
    })),
  });
  // The longest name of a project's own resources adds ten characters to this one.
  if (control.projects.some((project) => siteId(host, project).length > 53))
    throw new Error("Shorten the installation or project name.");
  const address = `${host}-site-*${suffix}`;
  const api = host + "-api";
  const url = "https://" + api + suffix;
  const provisioned = setup
    ? await client.provisionControl({ accountId, name, stateDirectory })
    : undefined;
  const resources = provisioned ?? (await installedControl(client, auth, host));
  if (
    new Set([
      resources.workflowCode.production,
      resources.workflowCode.preview,
      resources.bucketName,
      resources.ticketBucketName,
    ]).size !== 4
  )
    throw new Error("Workflow code requires separate private production and preview buckets.");
  const { production, preview } = resources;
  if (new Set([production.sites, production.runtimes, preview.sites, preview.runtimes]).size !== 4)
    throw new Error(
      "Sites and Runtimes require separate production and preview dispatch namespaces.",
    );
  const activationToken = secret("activation");
  const staff = Object.fromEntries(
    control.projects.map(({ project }) => [project, secret("runtime-" + project)]),
  );
  const queueName = host + "-jobs";
  if (provisioned) {
    // Seals each project's deployment record.
    for (const { project } of control.projects) secret("record-" + project);
    await provisionQueues({ accountId, name: host, stateDirectory });
    const { databaseId } = await provisionDatabase({
      accountId,
      name: host + "-staff",
      stateDirectory,
    });
    const workers = await installDispatch(
      auth,
      {
        ...provisioned,
        name: host,
        address,
        ingresses: control.projects.map((p) => host + "-site-" + p.project),
      },
      {
        dispatcher: await bundle("apps/dispatch/src/index.ts"),
        ingress: await bundle("apps/dispatch/src/ingress.ts"),
        gateway: await bundle("apps/sdk-gateway/src/index.ts"),
        workflowHost: await bundle("apps/workflow-host/src/index.ts"),
        outbound: await bundle("apps/outbound/src/index.ts"),
      },
    );
    await uploadWorker(auth, {
      name: api,
      owner: host,
      workersDev: true,
      schedules: ["* * * * *"],
      source: await bundle("apps/cloud-api/src/index.ts"),
      bindings: [
        { name: "RELEASES", type: "r2_bucket", bucket_name: resources.bucketName },
        { name: "DRAFT_PREVIEWS", type: "r2_bucket", bucket_name: resources.ticketBucketName },
        {
          name: "PRODUCTION_SITES",
          type: "dispatch_namespace",
          namespace: resources.production.sites,
        },
        {
          name: "PREVIEW_SITES",
          type: "dispatch_namespace",
          namespace: resources.preview.sites,
          outbound: { worker: { service: workers.outbound } },
        },
        {
          name: "PRODUCTION_RUNTIMES",
          type: "dispatch_namespace",
          namespace: resources.production.runtimes,
        },
        {
          name: "PREVIEW_RUNTIMES",
          type: "dispatch_namespace",
          namespace: resources.preview.runtimes,
          outbound: { worker: { service: workers.outbound } },
        },
        { name: "STAFF_TOKENS", type: "secret_text", text: JSON.stringify(staff) },
        { name: "STAFF_DB", type: "d1", id: databaseId },
        { name: "INSTALLATION", type: "plain_text", text: host },
        { name: "SITE_ADDRESS", type: "plain_text", text: address },
        { name: "STAFF_ORIGIN", type: "plain_text", text: url },
        { name: "STAFF_SECRET", type: "secret_text", text: secret("staff-auth") },
        { name: "ACTIVATION_TOKEN", type: "secret_text", text: activationToken },
        { name: "CONTROL", type: "json", json: JSON.parse(JSON.stringify(control)) },
      ],
    });
    await attachQueues({ accountId, name: host, stateDirectory }, api);
  }
  return {
    address,
    auth,
    queueName,
    host,
    url,
    credentials,
    config,
    control,
    resources,
    activationToken,
    secret,
    stateDirectory,
  };
}
