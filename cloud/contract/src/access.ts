import * as Context from "effect/Context";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSecurity from "effect/http-api/HttpApiSecurity";
import * as Schema from "effect/Schema";

import {
  CommandTooOld,
  DeployKeyRefused,
  OrganizationOwnerNeeded,
  LoginNeeded,
  NoProject,
  Refused,
} from "./errors.ts";
import type { OrganizationRole } from "./organization-roles.ts";
import type { SitePermission } from "./site-permissions.ts";

export type ProjectTask = SitePermission | "build" | "transfer";
export const NeedsPermission = Context.Reference<ProjectTask | null>(
  "@repo/cloud-contract/NeedsPermission",
  {
    defaultValue: () => null,
  },
);

export interface SiteGrant {
  readonly id: string;
  readonly permission: SitePermission;
}

/** Every call. One from a command that is too old is refused, and one that has a mistake in it. */
export class FromCommand extends HttpApiMiddleware.Service<FromCommand>()(
  "@repo/cloud-contract/FromCommand",
  { error: [CommandTooOld, Refused] },
) {}

export const projectAccess = ["preview", "production"] as const;
export const ProjectGrant = Schema.Struct({
  project: Schema.String,
  access: Schema.Literals(projectAccess),
});
export type ProjectGrant = typeof ProjectGrant.Type;

/** A project login can only use endpoints that opt in. */
export const AllowsProjectLogin = Context.Reference<ProjectGrant["access"] | null>(
  "@repo/cloud-contract/AllowsProjectLogin",
  { defaultValue: () => null },
);

/** Somebody with the login of a computer. */
export interface Person {
  readonly login: string;
  readonly grant:
    | (ProjectGrant & {
        readonly projectId: string;
        readonly permissions: readonly { readonly grantId: string }[];
      })
    | null;
  readonly account: { readonly id: string; readonly email: string };
}
/** A CI with a key that belongs to one project. */
export interface DeployKey {
  readonly keyId: string;
  readonly name: string;
  readonly projectId: string;
  readonly permissions: readonly { readonly grantId: string }[];
  readonly grantId: string;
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
    error: [LoginNeeded, DeployKeyRefused, Refused],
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

/** Who does something, as the list of what was done keeps it. */
export interface Actor {
  /** For a deploy key, that of whoever made it. */
  readonly accountId: string;
  readonly email: string;
  /** The name of the deploy key that did it. */
  readonly deployKey: string | null;
}

/** The record that gives somebody their role, so that a change can be saved only while it is there. */
export type Right =
  | {
      readonly from: "memberships";
      readonly id: string;
      readonly role: OrganizationRole;
      readonly ownerTerm: number;
    }
  | { readonly from: "administrators"; readonly id: string; readonly since: Date };

/** The project in the address of a call, once this caller may do with it what the call does. */
export class CurrentProject extends Context.Service<
  CurrentProject,
  {
    readonly id: string;
    readonly name: string;
    readonly organizationId: string;
    readonly offerId: string | null;
    readonly actor: Actor;
    readonly right: Right;
    readonly permissions: readonly SiteGrant[];
    readonly required: readonly SiteGrant[];
    readonly ownership: number;
    readonly credential?:
      | { readonly login: string; readonly scoped: boolean }
      | { readonly keyId: string };
  }
>()("@repo/cloud-contract/CurrentProject") {}

export class OnProject extends HttpApiMiddleware.Service<
  OnProject,
  { requires: CurrentCaller; provides: CurrentProject }
>()("@repo/cloud-contract/OnProject", {
  error: [NoProject, OrganizationOwnerNeeded, DeployKeyRefused],
}) {}

/** The start of the address of every call. */
export const apiPath = "/api";
/** What follows in every call about a project, and what the client fills in there. */
export const projectPath = "/projects/:project";
export const params = { project: Schema.String };
