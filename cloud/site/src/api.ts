import {
  AdminNeeded,
  CloudApi,
  CommandTooOld,
  contractVersion,
  CurrentCaller,
  CurrentPerson,
  CurrentProject,
  DeployKeyRefused,
  FromCommand,
  LoginNeeded,
  NeedsRole,
  NoProject,
  NotNow,
  OnlyPeople,
  OnProject,
  Refused,
  versionHeader,
  WithLogin,
} from "@repo/cloud-contract";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import { deleteProject } from "./deletion";
import { connectDomain, listDomains, removeDomain } from "./domains";
import { accountIdOf, openCaller } from "./keys";
import { endLogin, finishLogin } from "./logins";
import { openProjectFor } from "./people";
import { linkForOwner, listProjects, offerBuild, readStatus } from "./projects";
import { deleteSecret, listSecrets, saveSecrets } from "./secrets";
import { deploy, rollBack } from "./wanted";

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
      if (Number(headers[versionHeader] ?? 0) < contractVersion) return yield* new CommandTooOld();
      return yield* Effect.mapError(call, (error) =>
        HttpApiSchemaError.is(error) && error.kind === "Payload"
          ? new Refused({ reason: error.cause.message })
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
      if ("key" in caller) return yield* new DeployKeyRefused({ reason: "only deploys" });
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
        () => openProjectFor("key" in caller ? caller : caller.account, project, needed),
        NoProject,
        AdminNeeded,
        DeployKeyRefused,
      );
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

const project = HttpApiBuilder.group(CloudApi, "project", (calls) =>
  calls
    .handle("status", () =>
      Effect.flatMap(CurrentProject, (project) => answer(() => readStatus(project))),
    )
    .handle("offer", ({ payload }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => offerBuild(project, payload.manifest), Refused, NotNow),
      ),
    )
    .handle(
      "deploy",
      Effect.fnUntraced(function* ({ payload }) {
        const project = yield* CurrentProject;
        const caller = yield* CurrentCaller;
        const by = {
          accountId: accountIdOf(caller),
          deployKey: "key" in caller ? caller.name : null,
        };
        yield* answer(() => deploy(project, payload.build, by), Refused);
      }),
    )
    .handle("rollBack", ({ payload }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => rollBack(project, payload.release), Refused),
      ),
    )
    .handle("ownerLink", ({ payload }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => linkForOwner(project, payload.email), Refused, NotNow),
      ),
    ),
);

const secrets = HttpApiBuilder.group(CloudApi, "secrets", (calls) =>
  calls
    .handle("list", () =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => listSecrets(project), Refused, NotNow),
      ),
    )
    .handle("set", ({ params: { name }, payload }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => saveSecrets(project, [{ name, ...payload }]), Refused, NotNow),
      ),
    )
    .handle("delete", ({ params: { name } }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => deleteSecret(project, name), Refused, NotNow),
      ),
    ),
);

const domains = HttpApiBuilder.group(CloudApi, "domains", (calls) =>
  calls
    .handle("list", () =>
      Effect.flatMap(CurrentProject, (project) => answer(() => listDomains(project), Refused)),
    )
    .handle("connect", ({ params: { hostname }, payload }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(() => connectDomain(project, hostname, payload.main), Refused, NotNow),
      ),
    )
    .handle("remove", ({ params: { hostname } }) =>
      Effect.flatMap(CurrentProject, (project) =>
        answer(async () => ({ main: await removeDomain(project, hostname) }), Refused, NotNow),
      ),
    ),
);

const deletion = HttpApiBuilder.group(CloudApi, "deletion", (calls) =>
  calls.handle(
    "start",
    Effect.fnUntraced(function* () {
      const project = yield* CurrentProject;
      const caller = yield* CurrentCaller;
      const dataGoesAt = yield* answer(() => deleteProject(project, accountIdOf(caller)), Refused);
      return { dataGoesAt };
    }),
  ),
);

/** Cloudflare logs every request itself, but not why one failed. */
const logFailures = HttpRouter.middleware(
  Effect.tapCauseIf(Cause.hasDies, (cause) => Effect.logError("A call failed", cause)),
  { global: true },
);

export const { handler: answerCall } = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(CloudApi).pipe(
    Layer.provide([login, account, project, secrets, domains, deletion]),
    Layer.provide([fromCommand, withLogin, onlyPeople, onProject]),
    Layer.provideMerge(logFailures),
    Layer.provide(HttpServer.layerServices),
    // One isolate answers many requests, and work for one must never wait in the queue of another.
    Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))),
  ),
  { disableLogger: true },
);
