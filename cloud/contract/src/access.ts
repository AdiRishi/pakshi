import * as Context from "effect/Context";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSecurity from "effect/http-api/HttpApiSecurity";
import * as Schema from "effect/Schema";

import {
  AdminNeeded,
  CommandTooOld,
  DeployKeyRefused,
  LoginNeeded,
  NoProject,
  Refused,
} from "./errors.ts";

/** Every call. One from a command that is too old is refused, and one that has a mistake in it. */
export class FromCommand extends HttpApiMiddleware.Service<FromCommand>()(
  "@repo/cloud-contract/FromCommand",
  { error: [CommandTooOld, Refused] },
) {}

/** Somebody with the login of a computer. */
export interface Person {
  readonly login: string;
  readonly account: { readonly id: string; readonly email: string };
}
/** A CI with a key that belongs to one project. */
export interface DeployKey {
  readonly keyId: string;
  readonly name: string;
  readonly projectId: string;
  /** The account of the admin who made it. */
  readonly madeBy: string;
  readonly usedAt: Date | null;
}

export class CurrentCaller extends Context.Service<CurrentCaller, Person | DeployKey>()(
  "@repo/cloud-contract/CurrentCaller",
) {}

/** The login of `pakshi login` or a deploy key, as a bearer token. */
export class WithLogin extends HttpApiMiddleware.Service<WithLogin, { provides: CurrentCaller }>()(
  "@repo/cloud-contract/WithLogin",
  {
    requiredForClient: true,
    security: { login: HttpApiSecurity.bearer },
    error: [LoginNeeded, DeployKeyRefused],
  },
) {}

export class CurrentPerson extends Context.Service<CurrentPerson, Person>()(
  "@repo/cloud-contract/CurrentPerson",
) {}

/** For calls about somebody's own account, which a deploy key doesn't have. */
export class OnlyPeople extends HttpApiMiddleware.Service<
  OnlyPeople,
  { requires: CurrentCaller; provides: CurrentPerson }
>()("@repo/cloud-contract/OnlyPeople", { error: DeployKeyRefused }) {}

/** The project in the address of a call, once this caller may do with it what the call does. */
export class CurrentProject extends Context.Service<
  CurrentProject,
  { readonly id: string; readonly name: string; readonly organizationId: string }
>()("@repo/cloud-contract/CurrentProject") {}

export class OnProject extends HttpApiMiddleware.Service<
  OnProject,
  { requires: CurrentCaller; provides: CurrentProject }
>()("@repo/cloud-contract/OnProject", { error: [NoProject, AdminNeeded, DeployKeyRefused] }) {}

/** The start of the address of every call. */
export const apiPath = "/api";
/** What follows in every call about a project, and what the client fills in there. */
export const projectPath = "/projects/:project";
export const params = { project: Schema.String };
