import { BuildId, BuildManifest } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSecurity from "effect/http-api/HttpApiSecurity";
import * as Schema from "effect/Schema";

import { AdminNeeded, CommandTooOld, LoginNeeded, NoProject, NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";

/** Every call. One from a command that is too old is refused, and one that has a mistake in it. */
export class FromCommand extends HttpApiMiddleware.Service<FromCommand>()(
  "@repo/cloud-contract/FromCommand",
  { error: [CommandTooOld, Refused] },
) {}

/** Whose login came with a call. */
export class CurrentLogin extends Context.Service<
  CurrentLogin,
  { readonly id: string; readonly account: { readonly id: string; readonly email: string } }
>()("@repo/cloud-contract/CurrentLogin") {}

/** The login of `pakshi login`, as a bearer token. */
export class WithLogin extends HttpApiMiddleware.Service<WithLogin, { provides: CurrentLogin }>()(
  "@repo/cloud-contract/WithLogin",
  { requiredForClient: true, security: { login: HttpApiSecurity.bearer }, error: LoginNeeded },
) {}

/** The project in the address of a call, once this person may do with it what the call does. */
export class CurrentProject extends Context.Service<
  CurrentProject,
  { readonly id: string; readonly name: string }
>()("@repo/cloud-contract/CurrentProject") {}

export class OnProject extends HttpApiMiddleware.Service<
  OnProject,
  { requires: CurrentLogin; provides: CurrentProject }
>()("@repo/cloud-contract/OnProject", { error: [NoProject, AdminNeeded] }) {}

export const ProjectStatus = Schema.Struct({
  name: Schema.String,
  /** Where visitors find the site. */
  address: Schema.String,
  /** Where staff open Studio. */
  studio: Schema.String,
  /** Pakshi Cloud took it offline. */
  suspended: Schema.Boolean,
  /** What visitors get, or got before it was suspended. `null` before the first deployment. */
  live: Schema.NullOr(
    Schema.Struct({ release: Schema.Int, build: Schema.String, since: Schema.Date }),
  ),
  /** What happens now, in words for a person. `null` when the project is as somebody wanted it. */
  working: Schema.NullOr(Schema.String),
  /** Why the last deployment didn't work. A newer one takes it away. */
  refused: Schema.NullOr(Schema.Struct({ build: Schema.String, reason: Schema.String })),
  /** Builds that were live before, the last one first. */
  earlier: Schema.Array(
    Schema.Struct({ release: Schema.Int, by: Schema.NullOr(Schema.String), since: Schema.Date }),
  ),
});
export type ProjectStatus = typeof ProjectStatus.Type;

const login = HttpApiGroup.make("login").add(
  /** Ends what `pakshi login` began: the code from the page, and the secret that only this CLI has. */
  HttpApiEndpoint.post("finish", "/login", {
    payload: Schema.Struct({ secret: Schema.String, code: Schema.String }),
    success: Schema.Struct({ token: Schema.String, email: Schema.String }),
    error: Refused,
  }),
);

const account = HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.delete("logout", "/login"),
    HttpApiEndpoint.get("me", "/me", { success: Schema.Struct({ email: Schema.String }) }),
    HttpApiEndpoint.get("projects", "/projects", {
      success: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  )
  .middleware(WithLogin);

/** The name of the project, which is in the address of the group. */
const params = { project: Schema.String };

const project = HttpApiGroup.make("project")
  .add(
    HttpApiEndpoint.get("status", "/", { params, success: ProjectStatus }).annotate(
      NeedsRole,
      "developer",
    ),
    /** `offerBuild` in `cloud/projects`. */
    HttpApiEndpoint.post("offer", "/builds", {
      params,
      payload: Schema.Struct({ manifest: BuildManifest }),
      success: Schema.Struct({
        build: BuildId,
        missing: Schema.Array(
          Schema.Struct({
            hash: Schema.String,
            url: Schema.String,
            headers: Schema.Record(Schema.String, Schema.String),
          }),
        ),
      }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    /** Takes a build of which `offer` missed nothing. It returns at once, and `status` says how far it is. */
    HttpApiEndpoint.post("deploy", "/deploy", {
      params,
      payload: Schema.Struct({ build: BuildId }),
      error: Refused,
    }).annotate(NeedsRole, "developer"),
    /** The same for an earlier build: that of a release, or the one before the live one. */
    HttpApiEndpoint.post("rollBack", "/rollback", {
      params,
      payload: Schema.Struct({ release: Schema.NullOr(Schema.Int) }),
      /** `from` is the release that was live, also while a newer one was on its way. */
      success: Schema.Struct({ build: BuildId, release: Schema.Int, from: Schema.Int }),
      error: Refused,
    }).annotate(NeedsRole, "developer"),
    /** A link with which somebody becomes an owner in Studio, or gets a new password. */
    HttpApiEndpoint.post("ownerLink", "/owner", {
      params,
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Date }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "admin"),
  )
  .prefix("/projects/:project")
  .middleware(OnProject)
  .middleware(WithLogin);

/** Everything that the `pakshi` command asks the Cloud site. */
export const CloudApi = HttpApi.make("pakshi-cloud")
  .add(login, account, project)
  .middleware(FromCommand)
  .prefix("/api");
