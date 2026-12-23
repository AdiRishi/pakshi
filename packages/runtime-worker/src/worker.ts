import { makeContent } from "@pakshi/content-runtime";
import { emailHistory, makeEmail } from "@pakshi/email-runtime";
import { makeForms } from "@pakshi/forms-runtime";
import { makeMedia } from "@pakshi/media-runtime";
import type { AuthApi, SiteUser } from "@repo/auth-contract/site";
import type { ContentApi, Entry, Page, Query } from "@repo/content-contract";
import { expireReports, initializeReports } from "@repo/diagnostics";
import { checkEmail, cloudflareEmail, InvalidEmail } from "@repo/email-provider";
import {
  type PublishedForm,
  type SiteApi as SiteContract,
  SubmitInput,
  type SubmitResult,
  UploadInput,
  type UploadResult,
} from "@repo/forms-contract";
import { MediaId, MediaIds, MediaSize, type MediaApi, type MediaView } from "@repo/media-contract";
import type { Shop, ShopBinding, Visitor } from "@repo/payments-contract/api";
import type { ModuleBinding, ModuleRequest } from "@repo/protocol";
import {
  type Changes,
  type RecordQuery,
  type RecordsApi,
  type InvokeStaff,
  type Values,
  type WriteResult,
} from "@repo/records";
import { ModuleCatalogue } from "@repo/runtime-rpc";
import type { InvokeDiscount, InvokeJob, JobRelease } from "@repo/site-callbacks/types";
import { handleStaff } from "@repo/staff-api";
import { canPublish, initializeStaff } from "@repo/staff-directory";
import { serveStudio } from "@repo/studio-assets";
import { makeTestInbox } from "@repo/test-inbox";
import type { WorkflowRun, WorkflowRuntime } from "@repo/workflow-protocol";
import { WorkflowUnavailable } from "@repo/workflow-protocol/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { siteAuth } from "./auth.ts";
import { identifyGuest, initializeGuests, issueGuest } from "./guests.ts";
import {
  incompatibleSchema,
  planInstallation,
  activeRelease,
  handleSchema,
  privateRecords,
  projectRelease,
  local,
  runtimeDiscounts,
  runtimeJobs,
} from "./release.ts";
import { store, visitShop, type ShopBindings } from "./shop.ts";
import { webhook, type WebhookBindings } from "./webhook.ts";
import { workflowService, type WorkflowBindings } from "./workflows.ts";

interface Bindings extends ShopBindings, WebhookBindings, WorkflowBindings {
  readonly MEDIA?: R2Bucket;
  readonly FORM_FILES?: R2Bucket;
  readonly FORM_REPLAY_SECRET?: string;
  readonly EMAIL?: SendEmail;
  readonly EMAIL_FROM?: string;
  readonly EMAIL_TO?: string;
  readonly EMAIL_DESTINATION?: string;
}

const hasSender = Schema.is(Schema.Struct({ send: Schema.declare(Predicate.isFunction) }));

function notifications(env: Bindings) {
  const route = checkEmail({
    mode: env.MODE,
    notify: env.CONFIG.forms?.notify,
    email: { from: env.EMAIL_FROM, to: env.EMAIL_TO, destination: env.EMAIL_DESTINATION },
  });
  if (!route) return;
  if (route === "simulated") {
    const inbox = makeTestInbox(env.DB);
    return { inbox, email: makeEmail(env.DB, inbox) };
  }
  if (!hasSender(env.EMAIL)) {
    throw new InvalidEmail("Connect Cloudflare Email Service for forms.notify.");
  }
  return { inbox: undefined, email: makeEmail(env.DB, cloudflareEmail(env.EMAIL, route)) };
}

function mediaService({ CONFIG, DB, MEDIA }: Bindings) {
  if (!CONFIG.media) return;
  if (!MEDIA) throw new Error("Media requires a private storage binding.");
  return makeMedia(DB, MEDIA);
}

function collectionChange<A>(run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch(error) {
      if (incompatibleSchema(error)) return error;
      throw error;
    },
  });
}

function workflows(env: Bindings) {
  return workflowService(env, {
    invoke: (request) =>
      runSite(
        SiteApi.catalogue.invoke(env.DB, env.CONFIG, request, async () => ({
          user: null,
          guestId: null,
        })),
      ),
  });
}

function assemble(
  env: Bindings,
  context: ExecutionContext,
  release?: JobRelease,
  invokeJob?: InvokeJob,
  handlersReady = false,
) {
  const shop = store(env, context, { handlersReady });
  const runs = workflows(env);
  const delivery = notifications(env);
  const signIn = siteAuth(env);
  const media = mediaService(env);
  const records = privateRecords(env);
  const content = env.CONFIG.content && makeContent(env.DB, env.CONFIG.content, media);
  const forms =
    env.CONFIG.forms &&
    makeForms({
      db: env.DB,
      options: env.CONFIG.forms,
      files: env.FORM_FILES,
      webhook: webhook(env.CONFIG.forms.webhook, env.MODE, env),
      replaySecret: env.FORM_REPLAY_SECRET,
      email: delivery?.email ?? emailHistory(env.DB),
    });
  const initialize = Effect.gen(function* () {
    const initialization = yield* SiteApi.catalogue.plan(env.DB, env.CONFIG);
    const jobs = runtimeJobs(env);
    yield* jobs.initialize();
    yield* initializeGuests(env.DB);
    if (runs) yield* Effect.promise(runs.initialize);
    if (env.STAFF_PROJECT) yield* Effect.promise(() => initializeStaff(env.DB));
    if (delivery) {
      if (delivery.inbox) yield* delivery.inbox.initialize();
      yield* delivery.email.initialize();
    }
    if (signIn) {
      yield* Effect.promise(() => signIn.auth.initialize());
      if (signIn.mailbox) yield* Effect.promise(signIn.mailbox.initialize);
    }
    if (shop) yield* shop.initialize;
    if (env.CONFIG.access) yield* initializeReports(env.DB);
    const initialForms = forms && (yield* forms.prepareInitialization());
    if (media) yield* Effect.promise(() => media.initialize());
    const plan = yield* collectionChange(() => planInstallation(env, records, content));
    for (const step of initialization) {
      if (step === "collections") {
        if (plan) yield* collectionChange(plan.commit);
      } else if (step === "forms") {
        if (initialForms) yield* initialForms.seed;
      } else yield* step;
    }
    if (local(env)) yield* jobs.configure();
    return env.RUN_ID;
  });
  return {
    ...shop?.staff,
    shop,
    records,
    forms,
    content,
    media,
    notifications: delivery,
    jobs: () => runtimeJobs(env, release, invokeJob),
    workflows: runs,
    handleSchema: (request: Request) => handleSchema(env, request),
    initialize,
    testCodes: signIn?.mailbox?.list,
  };
}

async function runSite<A>(operation: Effect.Effect<A>) {
  try {
    return await Effect.runPromise(operation);
  } catch {
    throw new Error("The Runtime could not complete the request.");
  }
}

const isIdentifier = Schema.is(Schema.NonEmptyString);
const decodeSubmission = Schema.decodeOption(SubmitInput);
const decodeUpload = Schema.decodeOption(UploadInput);

const releaseProps = Schema.is(Schema.Struct({ release: Schema.NonEmptyString }));
const hasSchema = Schema.is(Schema.Struct({ schema: Schema.NonEmptyString }));
const isToken = Schema.is(Schema.String.check(Schema.isUUID(4)));

async function readContent<A>(
  env: Bindings,
  read: (content: ReturnType<typeof makeContent>) => Promise<A>,
) {
  if (!env.CONFIG.content) throw new Error("Content is disabled.");
  try {
    return await read(makeContent(env.DB, env.CONFIG.content, mediaService(env)));
  } catch {
    throw new Error("The Runtime could not complete the content request.");
  }
}

const isMediaId = Schema.is(MediaId);
const isMediaIds = Schema.is(MediaIds);
const isMediaSize = Schema.is(MediaSize);

export class SiteApi
  extends WorkerEntrypoint<Bindings>
  implements
    SiteContract,
    ContentApi,
    MediaApi,
    AuthApi,
    RecordsApi,
    ModuleBinding,
    ShopBinding<Shop>
{
  static readonly catalogue = new ModuleCatalogue();

  async shop<K extends keyof Shop>(
    operation: K,
    input: Shop[K]["input"],
    visitor: Visitor,
    schema?: string,
    invoke?: InvokeDiscount,
  ) {
    const user =
      visitor.cookie && operation !== "catalogue" ? await this.authUser(visitor.cookie) : null;
    try {
      const props = this.ctx.props;
      const discounts =
        operation === "prepare"
          ? await runtimeDiscounts(
              this.env,
              this.env.STAFF_PROJECT
                ? {
                    schema: hasSchema(props) ? props.schema : undefined,
                    ...(releaseProps(props) && { release: props.release }),
                  }
                : { schema },
              invoke,
            )
          : undefined;
      return await visitShop(this.env, operation, input, visitor, user, this.ctx, discounts);
    } catch {
      throw new Error("The Runtime could not complete the shop request.");
    }
  }

  invoke(request: ModuleRequest) {
    const { DB, CONFIG } = this.env;
    return runSite(
      SiteApi.catalogue.invoke(DB, CONFIG, request, async ({ cookie, guest }) => ({
        user: cookie ? await this.authUser(cookie) : null,
        guestId: guest ? await runSite(identifyGuest(DB, guest)) : null,
      })),
    );
  }

  async authHandle(request: Request): Promise<Response> {
    const service = siteAuth(this.env);
    if (!service) return new Response(null, { status: 404 });
    return service.auth.handle(request);
  }

  async authUser(cookie?: string): Promise<SiteUser | null> {
    if (cookie !== undefined && !isIdentifier(cookie)) return null;
    const service = siteAuth(this.env);
    if (!service) return null;
    try {
      return await service.auth.currentUser(cookie);
    } catch {
      throw new Error("Could not read the visitor session.");
    }
  }

  #projection() {
    const props = this.ctx.props;
    return projectRelease(this.env, hasSchema(props) ? props.schema : undefined);
  }

  async #records(cookie?: string) {
    const user = await this.authUser(cookie);
    if (!user) return null;
    const records = privateRecords(await this.#projection());
    return records && { records, owner: user.id };
  }

  async recordCreate(
    collection: string,
    key: string,
    values: Values,
    cookie?: string,
    retryOnly?: boolean,
  ): Promise<WriteResult> {
    const access = await this.#records(cookie);
    if (!access) return { status: "forbidden" };
    return access.records.create(
      access.owner,
      collection,
      key,
      values,
      retryOnly ? "retryOnly" : "create",
    );
  }

  async recordCreateIfAbsent(
    collection: string,
    key: string,
    values: Values,
    cookie?: string,
  ): Promise<WriteResult> {
    const access = await this.#records(cookie);
    if (!access) return { status: "forbidden" };
    return access.records.create(access.owner, collection, key, values, "ifAbsent");
  }

  async recordGet(collection: string, id: string, cookie?: string) {
    const access = await this.#records(cookie);
    if (!access) return null;
    return access.records.get(collection, id, access.owner);
  }

  async recordUpdate(
    collection: string,
    id: string,
    ifVersion: string,
    changes: Changes,
    cookie?: string,
  ): Promise<WriteResult> {
    const access = await this.#records(cookie);
    if (!access) return { status: "forbidden" };
    return access.records.update(collection, id, ifVersion, changes, access.owner);
  }

  async recordList(collection: string, query?: RecordQuery | string, cookie?: string) {
    const access = await this.#records(cookie);
    if (!access) return null;
    return access.records.list(collection, access.owner, query);
  }

  async mediaGetMany(ids: readonly string[]): Promise<readonly MediaView[]> {
    if (!isMediaIds(ids)) throw new Error("Invalid media IDs.");
    const media = mediaService(this.env);
    if (!media) return [];
    return media.getMany(ids);
  }

  async mediaRead(id: string, size: MediaSize): Promise<Response> {
    const media = mediaService(this.env);
    if (!media || !isMediaId(id) || !isMediaSize(size)) return new Response(null, { status: 404 });
    return media.read(id, size);
  }

  async contentList(collection: string, query: Query): Promise<Page> {
    return readContent(await this.#projection(), (content) => content.list(collection, query));
  }

  async contentGet(collection: string, id: string, query: Query): Promise<Entry | null> {
    if (!isIdentifier(id)) return null;
    return readContent(await this.#projection(), (content) => content.get(collection, id, query));
  }

  async contentPreview(token: string, fallback?: boolean): Promise<Entry | null> {
    if (!isToken(token)) return null;
    const props = this.ctx.props;
    const release = releaseProps(props) ? props.release : "";
    if (this.env.STAFF_ORIGIN && !release) return null;
    return readContent(await this.#projection(), (content) =>
      content.preview(token, fallback === true, release),
    );
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/ready") {
      await this.#projection();
      return new Response(this.env.RUN_ID, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  }

  guest(credential?: string) {
    return runSite(issueGuest(this.env.DB, credential));
  }

  async get(formId: string): Promise<PublishedForm | null> {
    if (!isIdentifier(formId)) return null;
    const { forms } = assemble(this.env, this.ctx);
    return forms ? runSite(forms.get(formId)) : null;
  }

  async upload(
    formId: string,
    input: UploadInput,
    request: Request,
    credential: string | undefined,
  ): Promise<UploadResult> {
    if (!this.env.FORM_FILES) return { status: "forbidden" };
    const guest = await runSite(identifyGuest(this.env.DB, credential));
    if (!guest) return { status: "forbidden" };
    const { forms } = assemble(this.env, this.ctx);
    if (!forms) return { status: "forbidden" };
    const upload = decodeUpload(input);
    if (
      !isIdentifier(formId) ||
      Option.isNone(upload) ||
      !(request instanceof Request) ||
      !request.body ||
      request.bodyUsed ||
      request.body.locked
    ) {
      return { status: "invalid", errors: { form: "file" } };
    }
    return runSite(forms.upload(formId, upload.value, request, guest));
  }

  async submit(
    formId: string,
    input: SubmitInput,
    credential: string | undefined,
  ): Promise<SubmitResult> {
    const guest = await runSite(identifyGuest(this.env.DB, credential));
    if (!guest) return { status: "forbidden" };
    const submission = decodeSubmission(input);
    if (!isIdentifier(formId) || Option.isNone(submission)) {
      return { status: "invalid", errors: { form: "Invalid submission" } };
    }
    const { forms, notifications } = assemble(this.env, this.ctx);
    if (!forms) return { status: "forbidden" };
    const result = await runSite(forms.submit(formId, submission.value, guest));
    if (this.env.CONFIG.forms?.webhook && result.status === "accepted") {
      this.ctx.waitUntil(Effect.runPromise(forms.drainWebhooks()));
    }
    if (notifications && result.status === "accepted") {
      this.ctx.waitUntil(Effect.runPromise(notifications.email.drain()));
    }
    return result;
  }
}

type Collections = ContentApi & RecordsApi;
type CollectionCall = {
  [K in keyof Collections]: [method: K, args: Parameters<Collections[K]>];
}[keyof Collections];

function workflowConnection(env: Bindings, allowed: boolean) {
  const service = allowed && workflows(env);
  if (!service) throw new WorkflowUnavailable();
  return service;
}

export class WorkflowOperations
  extends WorkerEntrypoint<Bindings, { revision: string }>
  implements WorkflowRuntime
{
  workflowInput(run: WorkflowRun) {
    return workflowConnection(this.env, this.ctx.props.revision === run.revision).workflowInput(
      run,
    );
  }

  workflowInvoke(run: WorkflowRun, request: ModuleRequest) {
    return workflowConnection(this.env, this.ctx.props.revision === run.revision).workflowInvoke(
      run,
      request,
    );
  }
}

export default class Runtime extends SiteApi implements WorkflowRuntime {
  workflowInput(run: WorkflowRun) {
    return workflowConnection(this.env, !!this.env.WORKFLOW_HOST).workflowInput(run);
  }

  workflowInvoke(run: WorkflowRun, request: ModuleRequest) {
    return workflowConnection(this.env, !!this.env.WORKFLOW_HOST).workflowInvoke(run, request);
  }

  async ready(revision?: string) {
    await projectRelease(this.env, revision);
    return this.env.RUN_ID;
  }

  async collection(revision: string, ...[method, args]: CollectionCall) {
    const site = new SiteApi(this.ctx, await projectRelease(this.env, revision));
    switch (method) {
      case "recordCreate":
        return site.recordCreate(...args);
      case "recordCreateIfAbsent":
        return site.recordCreateIfAbsent(...args);
      case "recordGet":
        return site.recordGet(...args);
      case "recordUpdate":
        return site.recordUpdate(...args);
      case "recordList":
        return site.recordList(...args);
      case "contentList":
        return site.contentList(...args);
      case "contentGet":
        return site.contentGet(...args);
      case "contentPreview":
        return site.contentPreview(...args);
    }
  }

  async managedRecords(request: Request, invoke: InvokeStaff) {
    if (this.env.STAFF_PROJECT) return new Response(null, { status: 403 });
    return this.#staff(request, invoke);
  }

  async managedJobs(request: Request, release: JobRelease, invoke: InvokeJob) {
    if (this.env.STAFF_PROJECT) return new Response(null, { status: 403 });
    return this.#staff(request, undefined, release, invoke);
  }

  async activateJobs(revision: string, release: JobRelease) {
    if (this.env.STAFF_PROJECT) throw new Error("The Runtime is standalone.");
    const env = await projectRelease(this.env, revision);
    await Effect.runPromise(runtimeJobs(env, release).configure(release.deployment));
  }

  async #staff(
    request: Request,
    invoke?: InvokeStaff,
    managed?: JobRelease,
    invokeJob?: InvokeJob,
  ) {
    const { pathname } = new URL(request.url);
    if (/^\/jobs(?:\/|$)/u.test(pathname) && !this.env.STAFF_PROJECT && !managed)
      return new Response(null, { status: 403 });
    const selected =
      pathname === "/schema/backfill" || /^\/(content|records|jobs)(\/|$)/u.test(pathname)
        ? await activeRelease(
            this.env,
            request.headers.get("X-Pakshi-Schema") ?? undefined,
            managed,
          )
        : { env: this.env };
    if (!selected) return new Response("A release is in progress.", { status: 503 });
    const { env, release } = selected;
    return handleStaff(request, env, () => assemble(env, this.ctx, release, invokeJob), invoke);
  }

  override async fetch(request: Request) {
    try {
      const { STAFF_PROJECT: project, STAFF_ORIGIN: origin } = this.env;
      if (project) {
        const url = new URL(request.url);
        const allowed = origin
          ? url.origin === origin
          : project === "local" && url.hostname === "127.0.0.1" && url.protocol === "http:";
        if (!allowed) return new Response("Forbidden", { status: 403 });
        if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) {
          const asset = serveStudio(request, this.env.SITE_ORIGIN);
          if (asset) return asset;
        }
      }
      if (this.env.PAYMENT_URL && request.url.startsWith(this.env.PAYMENT_URL + "test-payments/")) {
        const shop = store(this.env, this.ctx);
        if (shop) return await shop.fetch(request);
      }
      return await this.#staff(request);
    } catch (error) {
      if (error instanceof InvalidEmail) return new Response(error.message, { status: 400 });
      return new Response("The Runtime could not complete the request.", { status: 500 });
    }
  }

  override scheduled() {
    return this.drain();
  }

  async drain(
    authorize?: (actor: string) => Promise<boolean>,
    revision?: string,
    managed?: JobRelease,
    invokeJob?: InvokeJob,
  ) {
    const selected = await activeRelease(this.env, revision, managed);
    const env = selected?.env;
    const {
      forms,
      media,
      notifications: delivery,
      content,
      shop,
      workflows,
    } = assemble(env ?? this.env, this.ctx, selected?.release, invokeJob, managed !== undefined);
    const { DB, STAFF_PROJECT: project } = this.env;
    const check = project ? (actor: string) => canPublish(DB, project, actor) : authorize;
    const jobs =
      env &&
      (project || managed) &&
      (env.CONFIG.callbacks || selected?.release) &&
      runtimeJobs(env, selected?.release, invokeJob);
    // A managed route can switch before its handlers are registered.
    if (managed && jobs && selected.release)
      await Effect.runPromise(jobs.configure(managed.deployment));
    await Promise.all([
      shop && Effect.runPromise(shop.drain),
      jobs && Effect.runPromise(jobs.recover(selected?.release?.deployment)),
      this.env.CONFIG.access && Effect.runPromise(expireReports(DB)),
      delivery && Effect.runPromise(delivery.email.drain()),
      forms &&
        Effect.runPromise(
          Effect.andThen(
            forms.expire(),
            Effect.all([forms.sweep(), forms.drainWebhooks()], { concurrency: "unbounded" }),
          ),
        ),
      env && content && check && content.drain(check),
      media?.drain(),
      workflows?.recover(),
    ]);
  }
}
