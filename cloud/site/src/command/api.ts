import {
  AdminNeeded,
  CloudApi,
  CommandTooOld,
  CurrentCaller,
  CurrentPerson,
  CurrentProject,
  DeployKeyRefused,
  FromCommand,
  type GitUse,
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

import { exportDatabase, finishRestore, openDoor, planBackup, startRestore } from "../data/data";
import { openProjectFor } from "../people/people";
import { connectDomain, listDomains, removeDomain } from "../projects/domains";
import { endPreview, putPreview } from "../projects/previews";
import {
  linkForAccount,
  linkForOwner,
  listProjects,
  offerBuild,
  planDeployment,
  readStatus,
} from "../projects/projects";
import { deleteSecret, listSecrets, renewKey, saveSecrets } from "../projects/secrets";
import { askGit, findSource, openSource } from "../projects/source";
import { cancelOffer, offerProject } from "../projects/transfer";
import { deleteProject, deploy, rewind, rollBack } from "../projects/wanted";
import { accountIdOf, noteUse, openCaller } from "./keys";
import { endLogin, finishLogin } from "./logins";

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
    login: Effect.fnUntraced(function* (call, { credential }) {
      const caller = yield* answer(
        () => openCaller(Redacted.value(credential)),
        LoginNeeded,
        DeployKeyRefused,
      );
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
      const found = yield* answer(
        () => openProjectFor("keyId" in caller ? caller : caller.account, project, needed),
        NoProject,
        AdminNeeded,
        DeployKeyRefused,
      );
      if ("keyId" in caller) yield* answer(() => noteUse(caller));
      return yield* Effect.provideService(call, CurrentProject, found);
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
    .handle("me", () => Effect.map(CurrentPerson, ({ account: { email } }) => ({ email })))
    .handle("projects", () =>
      Effect.flatMap(CurrentPerson, ({ account }) => answer(() => listProjects(account.id))),
    ),
);

/** Does something with the project in the address, for whoever may do that. */
const forProject = <A, const Refusals extends readonly AnyError[]>(
  work: (
    project: typeof CurrentProject.Service,
    caller: typeof CurrentCaller.Service,
  ) => Promise<A>,
  ...refusals: Refusals
) =>
  Effect.gen(function* () {
    const project = yield* CurrentProject;
    const caller = yield* CurrentCaller;
    return yield* answer(() => work(project, caller), ...refusals);
  });

const project = HttpApiBuilder.group(CloudApi, "project", (calls) =>
  calls
    .handle("status", () => forProject(readStatus))
    .handle("offer", ({ payload }) =>
      forProject((project) => offerBuild(project, payload.manifest), Refused, NotNow),
    )
    .handle("plan", ({ payload }) =>
      forProject((project) => planDeployment(project, payload.manifest), Refused, NotNow),
    )
    .handle("deploy", ({ payload }) =>
      forProject(
        (project, caller) =>
          deploy(project, payload, {
            accountId: accountIdOf(caller),
            deployKey: "keyId" in caller ? caller.name : null,
          }),
        Refused,
      ),
    )
    .handle("rollBack", ({ payload }) =>
      forProject((project) => rollBack(project, payload.release), Refused),
    )
    .handle("preview", ({ payload }) =>
      forProject((project) => putPreview(project, payload.build), Refused, NotNow),
    )
    .handle("endPreview", () => forProject(endPreview, Refused, NotNow))
    .handle("ownerLink", ({ payload }) =>
      forProject((project) => linkForOwner(project, payload.email), Refused, NotNow),
    ),
);

/** One request of `git`, which gets the answer as it is. */
const passOnGit = Effect.fnUntraced(function* (
  use: GitUse,
  request: HttpServerRequest.HttpServerRequest,
) {
  const asked = yield* Effect.orDie(HttpServerRequest.toWeb(request));
  const answer = yield* forProject((project) => askGit(project, use, asked), Refused, NotNow);
  return HttpServerResponse.fromWeb(answer, { raw: true });
});

const source = HttpApiBuilder.group(CloudApi, "source", (calls) =>
  calls
    .handle("open", () => forProject(openSource, Refused, NotNow))
    .handle("find", ({ payload }) =>
      forProject((project) => findSource(project, payload.release), Refused, NotNow),
    )
    .handle("startSaving", ({ request }) => passOnGit("save", request))
    .handle("save", ({ request }) => passOnGit("save", request))
    .handle("startReading", ({ request }) => passOnGit("read", request))
    .handle("read", ({ request }) => passOnGit("read", request)),
);

const secrets = HttpApiBuilder.group(CloudApi, "secrets", (calls) =>
  calls
    .handle("list", () => forProject(listSecrets, Refused, NotNow))
    .handle("set", ({ params: { name }, payload }) =>
      forProject((project) => saveSecrets(project, [{ name, ...payload }]), Refused, NotNow),
    )
    .handle("delete", ({ params: { name } }) =>
      forProject((project) => deleteSecret(project, name), Refused, NotNow),
    )
    .handle("renewKey", () => forProject(renewKey, Refused, NotNow)),
);

const domains = HttpApiBuilder.group(CloudApi, "domains", (calls) =>
  calls
    .handle("list", () => forProject(listDomains, Refused))
    .handle("connect", ({ params: { hostname }, payload }) =>
      forProject((project) => connectDomain(project, hostname, payload.main), Refused, NotNow),
    )
    .handle("remove", ({ params: { hostname } }) =>
      forProject(
        async (project) => ({ main: await removeDomain(project, hostname) }),
        Refused,
        NotNow,
      ),
    ),
);

const transfer = HttpApiBuilder.group(CloudApi, "transfer", (calls) =>
  calls
    .handle("offer", ({ payload }) =>
      forProject(
        (project, caller) => offerProject(project, payload.email, accountIdOf(caller)),
        Refused,
      ),
    )
    .handle("cancel", () => forProject(cancelOffer)),
);

const deletion = HttpApiBuilder.group(CloudApi, "deletion", (calls) =>
  calls.handle("start", () =>
    forProject(
      async (project, caller) => ({
        dataGoesAt: await deleteProject(project, accountIdOf(caller)),
      }),
      Refused,
    ),
  ),
);

const data = HttpApiBuilder.group(CloudApi, "data", (calls) =>
  calls
    .handle("openImportDoor", () =>
      forProject((project) => openDoor(project, "import"), Refused, NotNow),
    )
    .handle("signInLink", ({ payload }) =>
      forProject((project) => linkForAccount(project, payload.email), Refused, NotNow),
    )
    .handle("planBackup", () => forProject(planBackup, Refused, NotNow))
    .handle("openBackupDoor", () =>
      forProject((project) => openDoor(project, "backup"), Refused, NotNow),
    )
    .handle("exportDatabase", ({ payload }) =>
      Effect.map(
        forProject((project) => exportDatabase(project, payload.bookmark), Refused, NotNow),
        (body) =>
          HttpServerResponse.raw(
            new Response(body, { headers: { "Content-Type": "application/zip" } }),
          ),
      ),
    )
    .handle("startRestore", ({ payload }) =>
      forProject(
        (project, caller) => startRestore(project, payload, accountIdOf(caller)),
        Refused,
        NotNow,
      ),
    )
    .handle("openRestoreDoor", () =>
      forProject((project) => openDoor(project, "restore"), Refused, NotNow),
    )
    .handle("finishRestore", () => forProject(finishRestore, Refused, NotNow))
    .handle("rewind", ({ payload }) =>
      forProject(
        (project, caller) => rewind(project, payload, accountIdOf(caller)),
        Refused,
        NotNow,
      ),
    ),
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
