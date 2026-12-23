import { Buffer } from "node:buffer";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { checkEmail, EmailRoute } from "@repo/email-provider";
import { hasFormFiles } from "@repo/module-plan";
import type { BuildFile, ReleaseBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";
import { parse } from "tldts";

import { cloudflare, type CloudflareAuth, json, script, type WorkerTarget } from "./api.ts";
import { uploadAssets } from "./assets.ts";
import {
  activeDeployment,
  backfillLoader,
  compatibility,
  configureWorker,
  ensureWorker,
  readRuntimeSource,
  stageVersion,
  workerModule,
} from "./standalone.ts";
import { registerWorkflow, workflowWorkerName } from "./workflows.ts";

export { registerWorkflow, workflowWorkerName } from "./workflows.ts";
export { cloudflare, type CloudflareAuth, CloudflareError } from "./api.ts";
export {
  activateWorker,
  activeDeployment,
  configureWorker,
  ensureWorker,
  getSubdomain,
  readRuntimeSource,
  stageRuntimeUpgrade,
} from "./standalone.ts";

export type WorkerBinding = { name: string } & (
  | { type: "workflow"; workflow_name: string; class_name: string }
  | { type: "worker_loader" }
  | { type: "dispatch_namespace"; namespace: string; outbound?: { worker: { service: string } } }
  | { type: "r2_bucket"; bucket_name: string }
  | {
      type: "service";
      service: string;
      entrypoint?: string;
      props?: Record<string, string | number>;
    }
  | { type: "plain_text" | "secret_text"; text: string }
  | { type: "json"; json: Schema.Json }
  | { type: "d1"; id: string }
  | { type: "send_email"; destination_address: string }
  | { type: "send_email"; allowed_sender_addresses: [string] }
);

function workerBody(
  mainModule: string,
  modules: readonly BuildFile[],
  bindings: readonly WorkerBinding[],
  options: { assets?: { jwt: string } | undefined; tags?: string[] } = {},
) {
  const body = new FormData();
  body.set(
    "metadata",
    JSON.stringify({
      main_module: mainModule,
      ...compatibility,
      bindings,
      ...options,
    }),
  );
  for (const { path, bytes } of modules) {
    body.set(
      path,
      new Blob([new Uint8Array(bytes)], { type: "application/javascript+module" }),
      path,
    );
  }
  return body;
}

function trustedBody(source: string, bindings: readonly WorkerBinding[], owner?: string) {
  return workerBody(
    workerModule,
    [{ path: workerModule, bytes: new TextEncoder().encode(source) }],
    bindings,
    owner ? { tags: [owner] } : undefined,
  );
}

type TrustedWorker = { name: string; source: string; bindings: readonly WorkerBinding[] } & (
  | { namespace: string }
  | { namespace?: never; owner: string; workersDev?: boolean; schedules?: readonly string[] }
);

export async function uploadWorker(auth: CloudflareAuth, worker: TrustedWorker) {
  if (worker.namespace === undefined) await ensureWorker(auth, worker.name, worker.owner);
  const body = trustedBody(
    worker.source,
    worker.bindings,
    worker.namespace === undefined ? worker.owner : undefined,
  );
  const receipt = await cloudflare(auth, script(worker), { method: "PUT", body });
  if (worker.namespace === undefined) {
    await configureWorker(auth, { ...worker, workersDev: worker.workersDev ?? false });
  }
  return receipt;
}

const workflowSettings = Schema.is(
  Schema.Struct({
    bindings: Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("service"),
        name: Schema.Literal("RUNTIME"),
        entrypoint: Schema.Literal("WorkflowOperations"),
        service: Schema.String,
        props: Schema.optionalKey(Schema.Struct({ revision: Schema.String })),
      }),
    ]),
  }),
);

export async function installWorkflow(
  auth: CloudflareAuth,
  {
    owner,
    runtime,
    revision,
    bytes,
  }: {
    owner: string;
    runtime: string;
    revision: string;
    bytes: Uint8Array | undefined;
  },
) {
  const name = workflowWorkerName(runtime, revision);
  let installed = await activeDeployment(auth, name, owner);
  if (!installed) {
    if (!bytes) throw new Error(`Missing retained workflow code for ${revision}.`);
    if (createHash("sha256").update(bytes).digest("hex") !== revision)
      throw new Error("The workflow bundle has changed since it was sealed.");
    await uploadWorker(auth, {
      name,
      owner,
      source: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      bindings: [
        {
          type: "service",
          name: "RUNTIME",
          service: runtime,
          entrypoint: "WorkflowOperations",
          props: { revision },
        },
      ],
    });
    installed = await activeDeployment(auth, name, owner);
  }
  if (!installed) throw new Error(`Could not confirm workflow code for ${revision}.`);
  const source = await readRuntimeSource(auth, name, installed.versionId);
  const settings = await cloudflare(auth, script({ name }) + "/settings");
  if (
    createHash("sha256").update(source).digest("hex") !== revision ||
    !workflowSettings(settings) ||
    settings.bindings[0].service !== runtime ||
    (settings.bindings[0].props && settings.bindings[0].props.revision !== revision)
  )
    throw new Error(`The installed workflow ${revision} has changed.`);
  await registerWorkflow(auth, {
    name,
    className: "SiteWorkflow",
    mode: bytes ? "install" : "retain",
  });
}

export interface WebhookSettings {
  readonly destination: string | undefined;
  readonly url: string | undefined;
  readonly secret: string | undefined;
}

interface Runtime {
  name: string;
  source: string;
  databaseId: string;
  mediaBucketName?: string;
  formFilesBucketName?: string;
  paymentBucketName?: string;
  paymentUrl?: string;
  staffToken: string;
  runId: string;
  config: ReleaseBuild["config"];
  siteOrigin: string;
  mode: "production" | "simulated";
  email?: EmailRoute;
  webhook?: WebhookSettings | undefined;
  formReplaySecret?: string | undefined;
  siteAuthSecret?: string | undefined;
  authEmailFrom?: string | undefined;
}

function publicEndpoint(value: string) {
  const url = URL.parse(value);
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    /[#\\\s]/u.test(value) ||
    !/^https:\/\/[^/@?#]+(?:[/?]|$)/iu.test(value)
  )
    return false;
  const { domain, isIcann, isSpecialUse } = parse(url.hostname, { detectSpecialUse: true });
  return domain !== null && isIcann && !isSpecialUse;
}

function signingSecret(value: string) {
  const bytes = Buffer.from(value.slice("whsec_".length), "base64");
  return bytes.length === 32 && value === "whsec_" + bytes.toString("base64");
}

function checkWebhook({ mode, config, webhook }: Pick<Runtime, "mode" | "config" | "webhook">) {
  const destination = config.forms?.webhook;
  if (!destination || mode !== "production") return;
  if (webhook?.destination !== destination)
    throw new Error("Set PAKSHI_WEBHOOK_DESTINATION to match forms.webhook.");
  const { url, secret } = webhook;
  if (!url || !publicEndpoint(url))
    throw new Error(
      "Set PAKSHI_WEBHOOK_URL to a public HTTPS URL without credentials or a fragment.",
    );
  if (!secret || !signingSecret(secret))
    throw new Error(
      "Set PAKSHI_WEBHOOK_SECRET to whsec_ followed by 32 random bytes encoded as base64.",
    );
  return { destination: webhook.destination, url, secret };
}

const isAddress = Schema.is(EmailRoute.fields.from);

function checkAuthSender({
  mode,
  config,
  authEmailFrom,
}: Pick<Runtime, "mode" | "config" | "authEmailFrom">) {
  if (!config.auth || mode === "simulated") return;
  if (!isAddress(authEmailFrom))
    throw new Error(
      "Set PAKSHI_AUTH_EMAIL_FROM to a Cloudflare Email Service sender for site sign-in.",
    );
  return authEmailFrom;
}

type Providers = Pick<Runtime, "mode" | "email" | "authEmailFrom" | "webhook">;

export function checkProviders(runtime: Providers & Pick<Runtime, "config">) {
  const email = checkEmail({ ...runtime, notify: runtime.config.forms?.notify });
  if (runtime.config.payments && runtime.mode !== "simulated")
    throw new Error("Connect a merchant account before publishing checkout.");
  if (runtime.config.payments?.presentation === "embedded")
    throw new Error("The simulated merchant requires hosted checkout.");
  return {
    mode: runtime.mode,
    ...(email && email !== "simulated" && { email }),
    authEmailFrom: checkAuthSender(runtime),
    webhook: checkWebhook(runtime),
  };
}

export function runtimeFingerprint(
  runtime: Providers & ({ runtimeSource: string } | { staffToken: string }),
) {
  const { mode, email, authEmailFrom, webhook } = runtime;
  const settings = [mode, email?.from, email?.to, email?.destination];
  if (authEmailFrom) settings.push(authEmailFrom);
  if (webhook) settings.push(webhook.destination, webhook.url, webhook.secret);
  if ("runtimeSource" in runtime)
    return createHash("sha256")
      .update(JSON.stringify([runtime.runtimeSource, ...settings]))
      .digest("hex");
  // A managed fingerprint is visible in the Worker settings. Keep addresses private.
  return createHmac("sha256", runtime.staffToken).update(JSON.stringify(settings)).digest("hex");
}

function bucketBindings({
  config,
  mediaBucketName,
  formFilesBucketName,
  paymentBucketName,
}: Pick<Runtime, "config" | "mediaBucketName" | "formFilesBucketName" | "paymentBucketName">) {
  const bindings: Extract<WorkerBinding, { type: "r2_bucket" }>[] = [];
  if (config.media) {
    if (!mediaBucketName) throw new Error("Media requires a private R2 bucket.");
    bindings.push({ name: "MEDIA", type: "r2_bucket", bucket_name: mediaBucketName });
  }
  if (hasFormFiles(config)) {
    if (!formFilesBucketName || formFilesBucketName === mediaBucketName)
      throw new Error("Forms requires a separate private R2 bucket for attachments.");
    bindings.push({ name: "FORM_FILES", type: "r2_bucket", bucket_name: formFilesBucketName });
  }
  if (config.payments) {
    if (
      !paymentBucketName ||
      paymentBucketName === mediaBucketName ||
      paymentBucketName === formFilesBucketName
    )
      throw new Error("Payments requires a separate private R2 bucket for recovery.");
    bindings.push({ name: "PAYMENT_ATTEMPTS", type: "r2_bucket", bucket_name: paymentBucketName });
  }
  return bindings;
}

function runtimeBindings(runtime: Runtime, providers = checkProviders(runtime)) {
  const { mode, staffToken, runId, config, databaseId } = runtime;
  if (!staffToken.trim()) throw new Error("Runtime requires a staff token.");
  const { email, authEmailFrom: sender, webhook } = providers;
  const bindings: WorkerBinding[] = [
    { name: "DB", type: "d1", id: databaseId },
    { name: "CONFIG", type: "json", json: Schema.decodeUnknownSync(Schema.Json)(config) },
    { name: "SITE_ORIGIN", type: "plain_text", text: runtime.siteOrigin },
    { name: "RUN_ID", type: "plain_text", text: runId },
    { name: "STAFF_TOKEN", type: "secret_text", text: staffToken },
    { name: "MODE", type: "plain_text", text: mode },
    ...bucketBindings(runtime),
  ];
  if (config.payments) {
    if (!runtime.paymentUrl) throw new Error("Missing the trusted checkout endpoint.");
    bindings.push({ name: "PAYMENT_URL", type: "plain_text", text: runtime.paymentUrl });
  }
  if (config.forms) {
    const { formReplaySecret } = runtime;
    if (
      !formReplaySecret ||
      formReplaySecret.length < 32 ||
      formReplaySecret === staffToken ||
      formReplaySecret === runtime.siteAuthSecret
    )
      throw new Error("Forms requires a separate replay secret.");
    bindings.push({ name: "FORM_REPLAY_SECRET", type: "secret_text", text: formReplaySecret });
  }
  if (config.auth) {
    if (
      !runtime.siteAuthSecret ||
      runtime.siteAuthSecret.length < 32 ||
      runtime.siteAuthSecret === staffToken
    )
      throw new Error("Auth requires a separate site secret.");
    bindings.push({ name: "SITE_AUTH_SECRET", type: "secret_text", text: runtime.siteAuthSecret });
    if (sender) {
      bindings.push(
        { name: "AUTH_EMAIL", type: "send_email", allowed_sender_addresses: [sender] },
        { name: "AUTH_EMAIL_FROM", type: "secret_text", text: sender },
      );
    }
  }
  if (email) {
    bindings.push(
      { name: "EMAIL", type: "send_email", destination_address: email.to },
      { name: "EMAIL_FROM", type: "secret_text", text: email.from },
      { name: "EMAIL_TO", type: "secret_text", text: email.to },
      { name: "EMAIL_DESTINATION", type: "plain_text", text: email.destination },
    );
  }
  if (webhook) {
    bindings.push(
      { name: "WEBHOOK_DESTINATION", type: "secret_text", text: webhook.destination },
      { name: "WEBHOOK_URL", type: "secret_text", text: webhook.url },
      { name: "WEBHOOK_SECRET", type: "secret_text", text: webhook.secret },
    );
  }
  return bindings;
}

interface ManagedRuntime extends Runtime {
  namespace: string;
  workflowHost?: {
    service: string;
    environment: string;
    props: Record<string, string | number>;
  };
}

export async function publishRuntime(auth: CloudflareAuth, runtime: ManagedRuntime) {
  const providers = checkProviders(runtime);
  const bindings = runtimeBindings(runtime, providers);
  if (runtime.workflowHost) {
    const { service, environment, props } = runtime.workflowHost;
    bindings.push(
      { name: "WORKFLOW_HOST", type: "service", service, props },
      { name: "WORKFLOW_ENVIRONMENT", type: "plain_text", text: environment },
    );
  }
  bindings.push({
    name: "PROVIDER_FINGERPRINT",
    type: "plain_text",
    text: runtimeFingerprint({ ...providers, staffToken: runtime.staffToken }),
  });
  const receipt = await uploadWorker(auth, { ...runtime, bindings });
  if (!hasUpload(receipt)) throw new Error("Cannot confirm the uploaded Runtime deployment.");
  return receipt.deployment_id;
}

// Cloudflare resolves both sides of a service binding against deployed versions.
export async function stageSiteTarget(auth: CloudflareAuth, name: string, owner: string) {
  await ensureWorker(auth, name, owner);
  const unavailable = "export default { fetch() { return new Response(null, {status: 503}) } }";
  return stageVersion(auth, name, trustedBody(unavailable, []));
}

export async function stageRuntime(
  auth: CloudflareAuth,
  runtime: Runtime & { owner: string; staffOrigin: string; project: string },
) {
  const bindings = runtimeBindings({ ...runtime, paymentUrl: new URL(runtime.staffOrigin).href });
  // A later site release can add callbacks without replacing the installed Runtime.
  await ensureWorker(auth, runtime.project, runtime.owner);
  bindings.push({ name: "SITE", type: "service", service: runtime.project });
  if (runtime.config.content) bindings.push(backfillLoader);
  const body = trustedBody(runtime.source, [
    ...bindings,
    { name: "STAFF_PROJECT", type: "plain_text", text: runtime.project },
    { name: "STAFF_ORIGIN", type: "plain_text", text: runtime.staffOrigin },
    { name: "STAFF_SECRET", type: "secret_text", text: randomBytes(32).toString("hex") },
  ]);
  await ensureWorker(auth, runtime.name, runtime.owner);
  return stageVersion(auth, runtime.name, body);
}

interface Gateway {
  name: string;
  namespace: string;
  service: string;
  props: Record<string, string>;
}

type Site = {
  build: ReleaseBuild;
  previous?: ReleaseBuild | undefined;
} & (
  | Gateway
  | {
      name: string;
      owner: string;
      service: string;
      release: string;
      schema?: string | undefined;
      namespace?: never;
    }
);

export async function stageSite(auth: CloudflareAuth, site: Site) {
  const path = script(site);
  if (site.namespace === undefined) await ensureWorker(auth, site.name, site.owner);
  const { build, previous, service } = site;
  const assets = await uploadAssets(auth, path, build.assets, previous?.assets);
  const binding: WorkerBinding = {
    type: "service",
    name: "PAKSHI",
    service,
    ...(site.namespace === undefined
      ? {
          entrypoint: "SiteApi",
          props: { release: site.release, ...(site.schema && { schema: site.schema }) },
        }
      : { props: site.props }),
  };
  const bindings: WorkerBinding[] = [binding];
  if (site.namespace === undefined)
    bindings.push(
      { name: "PAKSHI_BUILD_ID", type: "plain_text", text: build.id },
      { name: "PAKSHI_RELEASE", type: "plain_text", text: site.release },
    );
  const body = workerBody(build.mainModule, build.modules, bindings, { assets });
  if (site.namespace === undefined) return stageVersion(auth, site.name, body);
  await cloudflare(auth, path, { method: "PUT", body });
  return site.name;
}

const isSiteBindings = Schema.is(
  Schema.Array(
    Schema.Union([
      Schema.Struct({
        name: Schema.Literal("PAKSHI"),
        type: Schema.Literal("service"),
        service: Schema.NonEmptyString,
        entrypoint: Schema.optionalKey(Schema.Null),
        environment: Schema.optionalKey(Schema.NullOr(Schema.Literal("production"))),
        cross_account_grant: Schema.optionalKey(Schema.Null),
        props: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      }),
      Schema.Struct({ name: Schema.Literal("ASSETS"), type: Schema.Literal("assets") }),
    ]),
  ),
);

export async function verifySiteBinding(auth: CloudflareAuth, site: Gateway) {
  const bindings = await cloudflare(auth, `${script(site)}/bindings`);
  const services = isSiteBindings(bindings)
    ? bindings.filter((binding) => binding.type === "service")
    : [];
  const [gateway] = services;
  // Cloudflare omits service props on readback. The control Worker also checks
  // a fresh proof through the staged site before allowing the traffic switch.
  const props = gateway?.props;
  if (
    services.length !== 1 ||
    gateway?.service !== site.service ||
    (props &&
      (Object.keys(props).length !== Object.keys(site.props).length ||
        Object.entries(site.props).some(([key, value]) => props[key] !== value)))
  ) {
    throw new Error("Cloudflare did not confirm the expected Runtime connection.");
  }
}

const hasBindings = Schema.is(
  Schema.Struct({
    bindings: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        id: Schema.optionalKey(Schema.String),
        bucket_name: Schema.optionalKey(Schema.String),
        service: Schema.optionalKey(Schema.String),
        entrypoint: Schema.optionalKey(Schema.NullOr(Schema.String)),
        destination_address: Schema.optionalKey(Schema.NullOr(Schema.String)),
        allowed_sender_addresses: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
        text: Schema.optionalKey(Schema.String),
        json: Schema.optionalKey(Schema.Json),
      }),
    ),
  }),
);
const upload = Schema.Struct({ deployment_id: Schema.NonEmptyString });
const hasUpload = Schema.is(upload);
const hasDeployment = Schema.is(Schema.Struct({ script: Schema.NullOr(upload) }));

type RuntimeStorage = WorkerTarget &
  Pick<
    Runtime,
    | "databaseId"
    | "mediaBucketName"
    | "formFilesBucketName"
    | "paymentBucketName"
    | "runId"
    | "config"
  >;

async function readRuntimeBindings(auth: CloudflareAuth, target: RuntimeStorage) {
  const settings = await cloudflare(auth, script(target) + "/settings");
  if (!hasBindings(settings)) throw new Error("Cannot read the Runtime bindings.");
  const get = (name: string) => settings.bindings.find((b) => b.name === name);
  const db = get("DB");
  const expected = bucketBindings(target);
  const buckets = settings.bindings.filter(
    ({ name }) => name === "MEDIA" || name === "FORM_FILES" || name === "PAYMENT_ATTEMPTS",
  );
  if (
    db?.type !== "d1" ||
    db.id !== target.databaseId ||
    buckets.length !== expected.length ||
    expected.some(({ name, bucket_name }) => {
      const binding = get(name);
      return binding?.type !== "r2_bucket" || binding.bucket_name !== bucket_name;
    }) ||
    get("RUN_ID")?.text !== target.runId ||
    !isDeepStrictEqual(get("CONFIG")?.json, target.config)
  )
    throw new Error("The installed Runtime no longer matches this environment.");
  return get;
}

export async function verifyRuntimeStorage(
  auth: CloudflareAuth,
  target: RuntimeStorage & ({ namespace: string } | { versionId: string }),
) {
  await readRuntimeBindings(auth, target);
  if ("versionId" in target) return target.versionId;
  const deployment = await managedDeployment(auth, target);
  if (!deployment) throw new Error("The managed Runtime deployment is missing.");
  return deployment;
}

export async function managedDeployment(
  auth: CloudflareAuth,
  target: WorkerTarget & { namespace: string },
) {
  const metadata = await cloudflare(auth, script(target));
  if (!hasDeployment(metadata)) throw new Error("Cannot identify the managed Runtime deployment.");
  return metadata.script?.deployment_id ?? null;
}

export async function verifyManagedProviders(
  auth: CloudflareAuth,
  target: RuntimeStorage &
    Pick<ManagedRuntime, "namespace" | "siteOrigin" | "workflowHost" | "paymentUrl"> &
    Providers,
) {
  const get = await readRuntimeBindings(auth, target);
  const host = get("WORKFLOW_HOST");
  const scope = get("WORKFLOW_ENVIRONMENT");
  if (
    target.workflowHost &&
    (host || scope) &&
    (host?.type !== "service" ||
      host.service !== target.workflowHost.service ||
      host.entrypoint ||
      scope?.type !== "plain_text" ||
      scope.text !== target.workflowHost.environment)
  )
    throw new Error("The installed Runtime points at a different workflow host.");
  const sender = get("AUTH_EMAIL");
  const email = get("EMAIL");
  if (
    get("MODE")?.text !== target.mode ||
    get("SITE_ORIGIN")?.text !== target.siteOrigin ||
    get("PAYMENT_URL")?.text !== (target.config.payments ? target.paymentUrl : undefined) ||
    get("EMAIL_DESTINATION")?.text !== target.email?.destination ||
    (target.email
      ? email?.type !== "send_email" || email.destination_address !== target.email.to
      : email !== undefined) ||
    (target.authEmailFrom
      ? sender?.type !== "send_email" ||
        !isDeepStrictEqual(sender.allowed_sender_addresses, [target.authEmailFrom])
      : sender !== undefined)
  )
    throw new Error("The installed Runtime provider settings or site origin have changed.");
  const fingerprint = get("PROVIDER_FINGERPRINT");
  if (fingerprint && (fingerprint.type !== "plain_text" || !fingerprint.text))
    throw new Error("Cannot verify the installed Runtime provider settings.");
  return fingerprint?.text;
}

const hasRevision = Schema.is(
  Schema.Tuple([
    Schema.Struct({
      success: Schema.Literal(true),
      results: Schema.Tuple([Schema.Struct({ revision: Schema.Int })]),
    }),
  ]),
);

export async function syncAuthOrigin(
  auth: CloudflareAuth,
  { databaseId, hostname, active }: { databaseId: string; hostname: string; active: boolean },
) {
  async function query(sql: string, params: (string | number)[]) {
    const response = await cloudflare(
      auth,
      `/d1/database/${encodeURIComponent(databaseId)}/query`,
      json("POST", { sql, params }),
    );
    if (!hasRevision(response))
      throw new Error(
        "D1 could not confirm the visitor sign-in origin. Check the domain status and retry.",
      );
    return response[0].results[0].revision;
  }
  // Even an empty revocation must invalidate a timed-out activation still in flight.
  const revision = await query("SELECT revision FROM site_auth_origin WHERE singleton=1", []);
  const origin = active ? "?" : "NULLIF(origin, ?)";
  await query(
    `UPDATE site_auth_origin SET origin=${origin}, revision=revision+1
    WHERE singleton=1 AND revision=? RETURNING revision`,
    ["https://" + hostname, revision],
  );
}
