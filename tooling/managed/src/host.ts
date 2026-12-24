import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { controlConfigSchema, projectAccessSchema } from "@repo/cloud-client";
import { projectSchema } from "@repo/domains";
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

import { installDispatch } from "./dispatch.ts";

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

export async function bundle(entry: string) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../../../" + entry, import.meta.url))],
    platform: "neutral",
    mainFields: ["module", "main"],
    bundle: true,
    write: false,
    conditions: ["workerd", "worker", "import"],
    external: ["cloudflare:*", "node:*"],
    format: "esm",
    target: "es2023",
  });
  const [file] = result.outputFiles;
  if (!file) throw new Error("Worker bundle missing");
  return file.text;
}

const provider = { cloudflareToken, getSubdomain, activeDeployment, cloudflare, provisionControl };

type Resources = Awaited<ReturnType<typeof provisionControl>>;
type Installed = Omit<Resources, "workflowCode"> & Partial<Pick<Resources, "workflowCode">>;

async function installedControl(
  client: typeof provider,
  auth: CloudflareAuth,
  api: string,
  owner: string,
): Promise<Installed> {
  const live = await client.activeDeployment(auth, api, owner);
  if (!live) throw new Error("No active control Worker. Run setup first.");
  const version = await client.cloudflare(
    auth,
    `/workers/workers/${encodeURIComponent(api)}/versions/${encodeURIComponent(live.versionId)}`,
  );
  const { bindings } = z
    .object({
      bindings: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          namespace: z.string().nullish(),
          bucket_name: z.string().nullish(),
        }),
      ),
    })
    .parse(version);
  function resource(name: string, type: "dispatch_namespace" | "r2_bucket") {
    const matches = bindings.filter((binding) => binding.name === name);
    const [binding] = matches;
    const value = type === "r2_bucket" ? binding?.bucket_name : binding?.namespace;
    if (matches.length !== 1 || binding?.type !== type || !value)
      throw new Error(`Missing or invalid ${name} on the control Worker.`);
    return value;
  }
  function namespaces(stage: "PREVIEW" | "PRODUCTION") {
    return {
      sites: resource(stage + "_SITES", "dispatch_namespace"),
      runtimes: resource(stage + "_RUNTIMES", "dispatch_namespace"),
    };
  }
  return {
    bucketName: resource("RELEASES", "r2_bucket"),
    ticketBucketName: resource("DRAFT_PREVIEWS", "r2_bucket"),
    ...(bindings.some((binding) => binding.name.endsWith("_WORKFLOW_CODE")) && {
      workflowCode: {
        production: resource("PRODUCTION_WORKFLOW_CODE", "r2_bucket"),
        preview: resource("PREVIEW_WORKFLOW_CODE", "r2_bucket"),
      },
    }),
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
      hostname: host + "-site-" + project + suffix,
      accessDigest: hash(secret("access-" + project)),
    })),
  });
  if (control.projects.some((p) => p.hostname.slice(0, p.hostname.indexOf(".")).length > 63))
    throw new Error("Shorten the installation or project name.");
  const api = host + "-api";
  const url = "https://" + api + suffix;
  const provisioned = setup
    ? await client.provisionControl({ accountId, name, stateDirectory })
    : undefined;
  const resources = provisioned ?? (await installedControl(client, auth, api, host));
  if (
    resources.workflowCode &&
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
          name: "PRODUCTION_WORKFLOW_CODE",
          type: "r2_bucket",
          bucket_name: provisioned.workflowCode.production,
        },
        {
          name: "PREVIEW_WORKFLOW_CODE",
          type: "r2_bucket",
          bucket_name: provisioned.workflowCode.preview,
        },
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
        { name: "STAFF_ORIGIN", type: "plain_text", text: url },
        { name: "STAFF_SECRET", type: "secret_text", text: secret("staff-auth") },
        { name: "ACTIVATION_TOKEN", type: "secret_text", text: activationToken },
        { name: "CONTROL", type: "json", json: JSON.parse(JSON.stringify(control)) },
      ],
    });
    await attachQueues({ accountId, name: host, stateDirectory }, api);
  }
  return {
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
