import {
  AllowsProjectLogin,
  CloudApi,
  CommandTooOld,
  CurrentCaller,
  CurrentPerson,
  CurrentProject,
  DeployKeyRefused,
  FromCommand,
  type GitUse,
  isAllowed,
  OrganizationOwnerNeeded,
  LoginNeeded,
  NeedsRole,
  NoProject,
  NotNow,
  OnlyPeople,
  OnProject,
  Refused,
  WithLogin,
} from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import { describeIssue } from "@repo/definition/schema";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Stream from "effect/Stream";

import { exportDatabase, finishRestore, openDoor, planBackup, startRestore } from "../data/data";
import { openProjectFor } from "../people/people";
import { connectDomain, listDomains, removeDomain } from "../projects/domains";
import { readFailures, readRequest } from "../projects/failures";
import { endPreview, listPreviews, putPreview } from "../projects/previews";
import {
  findProblems,
  linkForAccount,
  linkForOwner,
  listProjects,
  offerBuild,
  planDeployment,
  readStatus,
  uploadFile,
} from "../projects/projects";
import { deleteSecret, listSecrets, renewKey, saveSecrets } from "../projects/secrets";
import { askGit, findSource, openSource } from "../projects/source";
import { cancelOffer, transferProject } from "../projects/transfer";
import { deleteProject, deploy, rewind, rollBack } from "../projects/wanted";
import { noteUse, openCaller } from "./keys";
import { describeGrant, endLogin, finishLogin } from "./logins";

// What the `pakshi` command asks. All that it does is plain code, which the pages use as well.

type AnyError = abstract new (...values: never) => Error;

/** Runs plain code. What it throws reaches the CLI if it is one of these, and is our mistake if not. */
const answer = <A, const Refusals extends readonly AnyError[]>(
  work: () => Promise<A>,
  ...refusals: Refusals
) => {
  const isRefusal = (error: unknown): error is InstanceType<Refusals[number]> =>
    refusals.some((refusal) => error instanceof refusal);
  return Effect.promise(work).pipe(
    Effect.catchDefect((error) => (isRefusal(error) ? Effect.fail(error) : Effect.die(error))),
  );
};

const fromCommand = Layer.succeed(
  FromCommand,
  FromCommand.of(
    Effect.fnUntraced(function* (call) {
      const { headers } = yield* HttpServerRequest.HttpServerRequest;
      if (Number(headers[commandVersionHeader] ?? 0) < commandVersion)
        return yield* new CommandTooOld();
      return yield* Effect.mapError(call, (error) =>
        HttpApiSchemaError.is(error) && error.kind === "Payload"
          ? new Refused({ reason: describeIssue(error.cause.issue) })
          : error,
      );
    }),
  ),
);

const withLogin = Layer.succeed(
  WithLogin,
  WithLogin.of({
    login: Effect.fnUntraced(function* (call, { credential, endpoint }) {
      const caller = yield* answer(
        () => openCaller(Redacted.value(credential)),
        LoginNeeded,
        DeployKeyRefused,
      );
      if ("grant" in caller && caller.grant) {
        const access = Context.get(endpoint.annotations, AllowsProjectLogin);
        if (access === null)
          return yield* new Refused({
            reason: "This command isn't available with a project login.",
          });
        if (access === "production" && caller.grant.access !== "production")
          return yield* new Refused({
            reason: `This login can only build and preview ${caller.grant.project}. Deploying to production needs separate approval.`,
          });
      }
      return yield* Effect.provideService(call, CurrentCaller, caller);
    }),
  }),
);

const onlyPeople = Layer.succeed(
  OnlyPeople,
  OnlyPeople.of(
    Effect.fnUntraced(function* (call) {
      const caller = yield* CurrentCaller;
      if ("keyId" in caller) return yield* new DeployKeyRefused({ reason: "only deploys" });
      return yield* Effect.provideService(call, CurrentPerson, caller);
    }),
  ),
);

/** The one place that decides who may do something with a project, for every call. */
const onProject = Layer.succeed(
  OnProject,
  OnProject.of(
    Effect.fnUntraced(function* (call, { endpoint }) {
      const caller = yield* CurrentCaller;
      const { project = "" } = yield* HttpRouter.params;
      const needed = Context.get(endpoint.annotations, NeedsRole);
      if ("grant" in caller && caller.grant) {
        const { target } = caller.grant;
        if (target.name !== project) return yield* new NoProject({ project });
        if (!isAllowed(target.role, needed)) return yield* new OrganizationOwnerNeeded();
        return yield* Effect.provideService(call, CurrentProject, {
          ...target,
          credential: { login: caller.login, scoped: true },
        });
      }
      const found = yield* answer(
        () => openProjectFor("keyId" in caller ? caller : caller.account, project, needed),
        NoProject,
        OrganizationOwnerNeeded,
        DeployKeyRefused,
      );
      if ("keyId" in caller) yield* answer(() => noteUse(caller));
      const credential =
        "keyId" in caller ? { keyId: caller.keyId } : { login: caller.login, scoped: false };
      return yield* Effect.provideService(call, CurrentProject, { ...found, credential });
    }),
  ),
);

const login = HttpApiBuilder.group(CloudApi, "login", (calls) =>
  calls.handle("finish", ({ payload }) => answer(() => finishLogin(payload), Refused)),
);

const account = HttpApiBuilder.group(CloudApi, "account", (calls) =>
  calls
    .handle("logout", () =>
      Effect.flatMap(CurrentPerson, ({ login }) => answer(() => endLogin(login))),
    )
    .handle("me", () =>
      Effect.map(CurrentPerson, ({ account: { email }, grant }) => ({
        email,
        grant: describeGrant(grant),
      })),
    )
    .handle("projects", () =>
      Effect.flatMap(CurrentPerson, ({ account, grant }) =>
        answer(async () => (grant ? [{ name: grant.project }] : listProjects(account.id))),
      ),
    ),
);

/**
 * Does something with the project in the address, for whoever may do that. Their role can end in the
 * moment between, which is `NoProject` as well.
 */
const forProject = <A, const Refusals extends readonly AnyError[]>(
  work: (project: typeof CurrentProject.Service) => Promise<A>,
  ...refusals: Refusals
) =>
  Effect.flatMap(CurrentProject, (project) => answer(() => work(project), NoProject, ...refusals));

/** The same for what the platform does. It can say no, or that something else works on the project now. */
const onPlatform = <A>(work: (project: typeof CurrentProject.Service) => Promise<A>) =>
  forProject(work, Refused, NotNow);

const project = HttpApiBuilder.group(CloudApi, "project", (calls) =>
  calls
    .handle("status", () => forProject(readStatus))
    .handle("problems", () => forProject(findProblems, Refused, NotNow))
    .handle("failures", ({ query }) =>
      onPlatform((project) =>
        readFailures(project, Math.min(Math.max(Math.trunc(query.limit), 1), 2_000)),
      ),
    )
    .handle("request", ({ params }) =>
      onPlatform((project) => readRequest(project, params.request)),
    )
    .handle("offer", ({ payload }) =>
      onPlatform((project) => offerBuild(project, payload.manifest)),
    )
    .handle("upload", ({ params: { build, hash }, payload }) =>
      onPlatform((project) =>
        uploadFile(project, build, { hash, body: Stream.toReadableStream(payload) }),
      ),
    )
    .handle("plan", ({ payload }) =>
      onPlatform((project) => planDeployment(project, payload.manifest)),
    )
    .handle("deploy", ({ payload }) => forProject((project) => deploy(project, payload), Refused))
    .handle("rollBack", ({ payload }) =>
      forProject((project) => rollBack(project, payload.release), Refused),
    )
    .handle("preview", ({ payload }) => onPlatform((project) => putPreview(project, payload)))
    .handle("previews", () => forProject(listPreviews))
    .handle("endPreview", ({ params }) =>
      onPlatform(async (project) => {
        const { pending } = await endPreview(project, params.preview);
        if (pending)
          throw new NotNow({
            reason:
              "Pakshi withdrew this preview. Its URL may still work until the host removes it. Pakshi will retry automatically.",
          });
      }),
    )
    .handle("ownerLink", ({ payload }) =>
      onPlatform((project) => linkForOwner(project, payload.email)),
    ),
);

/** One request of `git`, which gets the answer as it is. */
const passOnGit = Effect.fnUntraced(function* (
  use: GitUse,
  request: HttpServerRequest.HttpServerRequest,
) {
  const asked = yield* Effect.orDie(HttpServerRequest.toWeb(request));
  const answer = yield* onPlatform((project) => askGit(project, use, asked));
  return HttpServerResponse.fromWeb(answer, { raw: true });
});

const source = HttpApiBuilder.group(CloudApi, "source", (calls) =>
  calls
    .handle("open", () => onPlatform(openSource))
    .handle("find", ({ payload }) => onPlatform((project) => findSource(project, payload.release)))
    .handle("startSaving", ({ request }) => passOnGit("save", request))
    .handle("save", ({ request }) => passOnGit("save", request))
    .handle("startReading", ({ request }) => passOnGit("read", request))
    .handle("read", ({ request }) => passOnGit("read", request)),
);

const secrets = HttpApiBuilder.group(CloudApi, "secrets", (calls) =>
  calls
    .handle("list", () => onPlatform(listSecrets))
    .handle("set", ({ params: { name }, payload }) =>
      onPlatform((project) => saveSecrets(project, [{ name, ...payload }])),
    )
    .handle("delete", ({ params: { name } }) =>
      onPlatform((project) => deleteSecret(project, name)),
    )
    .handle("renewKey", () => onPlatform(renewKey)),
);

const domains = HttpApiBuilder.group(CloudApi, "domains", (calls) =>
  calls
    .handle("list", () => forProject(listDomains, Refused))
    .handle("connect", ({ params: { hostname }, payload }) =>
      onPlatform((project) => connectDomain(project, hostname, payload.main)),
    )
    .handle("remove", ({ params: { hostname } }) =>
      onPlatform(async (project) => ({ main: await removeDomain(project, hostname) })),
    ),
);

const transfer = HttpApiBuilder.group(CloudApi, "transfer", (calls) =>
  calls
    .handle("start", ({ payload }) =>
      forProject((project) => transferProject(project, payload.organization), Refused),
    )
    .handle("cancel", () =>
      forProject((project) => cancelOffer(project, project.offerId), Refused),
    ),
);

const deletion = HttpApiBuilder.group(CloudApi, "deletion", (calls) =>
  calls.handle("start", () =>
    forProject(
      async (project) => ({
        dataGoesAt: await deleteProject(project),
      }),
      Refused,
    ),
  ),
);

const data = HttpApiBuilder.group(CloudApi, "data", (calls) =>
  calls
    .handle("openImportDoor", () => onPlatform((project) => openDoor(project, "import")))
    .handle("signInLink", ({ payload }) =>
      onPlatform((project) => linkForAccount(project, payload.email)),
    )
    .handle("planBackup", () => onPlatform(planBackup))
    .handle("openErasureDoor", () => onPlatform((project) => openDoor(project, "erasures")))
    .handle("openBackupDoor", () => onPlatform((project) => openDoor(project, "backup")))
    .handle("exportDatabase", ({ payload }) =>
      Effect.map(
        onPlatform((project) => exportDatabase(project, payload.bookmark)),
        (body) =>
          HttpServerResponse.raw(
            new Response(body, { headers: { "Content-Type": "application/zip" } }),
          ),
      ),
    )
    .handle("startRestore", ({ payload }) =>
      onPlatform((project) => startRestore(project, payload)),
    )
    .handle("openRestoreDoor", () => onPlatform((project) => openDoor(project, "restore")))
    .handle("finishRestore", ({ payload }) =>
      onPlatform((project) => finishRestore(project, payload)),
    )
    .handle("rewind", ({ payload }) => onPlatform((project) => rewind(project, payload))),
);

/** Cloudflare logs every request itself, but not why one failed. */
const logFailures = HttpRouter.middleware(
  Effect.tapCauseIf(Cause.hasDies, (cause) => Effect.logError("A call failed", cause)),
  { global: true },
);

export const { handler: answerCall } = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(CloudApi).pipe(
    Layer.provide([login, account, project, source, secrets, domains, transfer, deletion, data]),
    Layer.provide([fromCommand, withLogin, onlyPeople, onProject]),
    Layer.provideMerge(logFailures),
    Layer.provide(HttpServer.layerServices),
    // One isolate answers many requests, and work for one must never wait in the queue of another.
    Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))),
  ),
  { disableLogger: true },
);
