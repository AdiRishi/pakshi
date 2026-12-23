import { activationSchema, maxUploadBytes, type Project } from "@repo/cloud-contract";
import {
  digestSchema,
  operatorSchema,
  type Route,
  routeKey,
  routeSchema,
  runtimeName,
  siteName,
} from "@repo/domains";
import { releaseRevision } from "@repo/module-plan";
import type { InvokeStaff } from "@repo/records/types";
import { decodeBuild } from "@repo/release-format";
import { dispatchSite } from "@repo/site-callbacks/dispatch";
import type { InvokeJob } from "@repo/site-callbacks/types";
import { workflowRevisions } from "@repo/workflow-protocol";

import { selectWorkflows, type WorkflowPublisher } from "./workflows.ts";

const createOnly = new Headers({ "If-None-Match": "*" });

export async function release(bucket: R2Bucket, target: Project) {
  const key = routeKey(target.hostname);
  const object = await bucket.get(key);
  if (!object) return { route: null, key, onlyIf: createOnly };
  const route = routeSchema.parse(await object.json());
  if (
    route.hostname !== target.hostname ||
    route.project !== target.project ||
    route.environment !== target.environment ||
    route.owner !== target.owner
  ) {
    throw new Error("The saved route belongs to a different project or owner.");
  }
  return { route, key, onlyIf: { etagMatches: object.etag } };
}

function builds(target: Project) {
  return `builds/${target.environment}/${target.project}/`;
}

export async function list(bucket: R2Bucket, target: Project) {
  const prefix = builds(target);
  const ids = [];
  let page = await bucket.list({ prefix });
  for (;;) {
    for (const object of page.objects) ids.push(object.key.slice(prefix.length));
    if (!page.truncated) return Response.json(ids);
    page = await bucket.list({ prefix, cursor: page.cursor });
  }
}

const missing = () => new Response("Build not found", { status: 404 });

export async function get(bucket: R2Bucket, target: Project, id: string) {
  if (!digestSchema.safeParse(id).success) return missing();
  const object = await bucket.get(builds(target) + id);
  if (!object) return missing();
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Pakshi-Uploaded-By": operatorSchema.parse(object.customMetadata?.uploadedBy),
    },
  });
}

export async function upload(
  bucket: R2Bucket,
  target: Project,
  id: string,
  uploadedBy: string,
  request: Request,
) {
  const length = request.headers.get("Content-Length");
  if (!length) return new Response("Missing content length", { status: 411 });
  if (Number(length) > maxUploadBytes) return new Response("Build exceeds 8 MiB", { status: 413 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  try {
    if (decodeBuild(bytes).id !== id) return new Response("Unexpected build ID", { status: 400 });
  } catch {
    return new Response("Invalid release build", { status: 400 });
  }
  // A retry of the same content must preserve the original source attribution.
  await bucket.put(builds(target) + id, bytes, {
    onlyIf: createOnly,
    customMetadata: { uploadedBy },
  });
  return new Response(null, { status: 204 });
}

const stale = () => new Response("Project or deployment changed", { status: 409 });

export interface SiteNamespace {
  get(...args: Parameters<DispatchNamespace["get"]>): {
    staffAction: InvokeStaff;
    job: InvokeJob;
    fetch(request: Request): Promise<Response>;
  };
}

async function ready(sites: SiteNamespace, route: Route, expected: string) {
  const worker = dispatchSite(sites, route.site);
  const request = new Request(`https://${route.hostname}/api/ready`, { redirect: "manual" });
  const response = await worker.fetch(request);
  if (response.status !== 200 || response.redirected || !response.body) return false;

  // Limit the untrusted response to the 64 ASCII bytes of the expected digest.
  const bytes = new Uint8Array(expected.length);
  let offset = 0;
  for await (const chunk of response.body) {
    if (offset + chunk.byteLength > bytes.length) return false;
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (
    offset !== bytes.length ||
    !crypto.subtle.timingSafeEqual(bytes, new TextEncoder().encode(expected))
  )
    return false;
  const page = await worker.fetch(
    new Request(`https://${route.hostname}/`, { redirect: "manual" }),
  );
  await page.body?.cancel();
  return page.status === 200 && !page.redirected;
}

export async function prepareActivation(
  bucket: R2Bucket,
  target: Project,
  activatedBy: string,
  request: Request,
) {
  const input = activationSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response("Invalid activation", { status: 400 });
  const { expectedReady, upgradeRuntime, ...plan } = input.data;
  if (upgradeRuntime && activatedBy !== target.owner)
    return new Response("Forbidden", { status: 403 });
  if (
    plan.owner !== target.owner ||
    plan.hostname !== target.hostname ||
    plan.environment !== target.environment
  )
    return stale();
  const buildKey = builds(target) + plan.buildId;
  const saved = await bucket.get(buildKey);
  if (!saved) return missing();
  const approved = decodeBuild(new Uint8Array(await saved.arrayBuffer()));
  const callbacks = Boolean(approved.config.callbacks);
  if (
    approved.id !== plan.buildId ||
    (callbacks && !plan.schema) ||
    (plan.schema && (await releaseRevision(approved.config)).id !== plan.schema)
  )
    return stale();
  const { route, key, onlyIf } = await release(bucket, target);
  if ((route?.deployment ?? 0) !== plan.deployment) return stale();
  if ((route?.schema && !plan.schema) || (plan.schema && !route && !callbacks)) return stale();
  if (upgradeRuntime && route?.schema !== plan.schema) return stale();
  if (upgradeRuntime && (route?.buildId !== plan.buildId || route.runtimeAttempt === plan.attempt))
    return stale();

  const runtimeAttempt = upgradeRuntime ? plan.attempt : route?.runtimeAttempt;
  const next = { ...plan, project: target.project, deployment: plan.deployment + 1 };
  const workflows = approved.workflows ?? [];
  const record = routeSchema.parse({
    ...next,
    previousBuildId: route?.buildId === plan.buildId ? route.previousBuildId : route?.buildId,
    ...(callbacks && { callbacks: true }),
    ...(plan.schema && {
      installationBuild: route?.installationBuild ?? route?.buildId ?? plan.buildId,
    }),
    ...((workflows.length || route?.workflows) && { workflows: workflowRevisions(workflows) }),
    site: siteName(next),
    runtime: runtimeName(target, runtimeAttempt),
    runtimeAttempt,
    activatedBy,
    accessDigest: target.accessDigest,
    ...expiry(target),
  });
  return {
    record,
    workflows,
    key,
    onlyIf,
    expectedReady,
    upgradeRuntime,
    configureJobs: callbacks || route?.callbacks,
  };
}

export async function activate(
  bucket: R2Bucket,
  target: Project,
  activatedBy: string,
  request: Request,
  sites: SiteNamespace,
  publisher: WorkflowPublisher,
  activateJobs: (route: Route, revision: string) => Promise<void>,
) {
  const activation = await prepareActivation(bucket, target, activatedBy, request);
  if (activation instanceof Response) return activation;
  const { record, key, onlyIf, expectedReady } = activation;
  if (!(await ready(sites, record, expectedReady))) {
    return new Response("Staged site failed its Runtime readiness check", { status: 502 });
  }
  const rejected = await selectWorkflows(publisher, record, activation.workflows);
  if (rejected) return rejected;
  if (record.environment === "preview" && record.expiresAt <= Date.now()) {
    return new Response("Preview expired", { status: 410 });
  }
  const saved = await bucket.put(key, JSON.stringify(record), { onlyIf });
  if (!saved) return stale();
  if (activation.configureJobs && record.schema) await activateJobs(record, record.schema);
  return (await selectWorkflows(publisher, record)) ?? Response.json(record);
}

function expiry(target: Project) {
  if (target.environment === "preview") return { expiresAt: target.expiresAt };
}
