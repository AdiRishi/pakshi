import type { Permission } from "@repo/definition";
import { directoriesOf, scopeBindings } from "@repo/fields";
import {
  Call,
  Database,
  loadRelease,
  onlyRefusals,
  readerFor,
  releaseIdentity,
  rowsOf,
  type Staff,
  staffRefusal,
  type TextLanguage,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Browser, Browsers } from "../browser/browser.ts";
import { forStaff } from "../texts/staff/index.ts";
import { checkActiveScopes } from "./active-scopes.ts";
import { isAppRequired } from "./app-required.ts";
import { nameRole, permissionsOfRole, readRoles } from "./roles.ts";

/** The member of staff who asks, as the database knows them at this moment. */
export class Member extends Context.Service<
  Member,
  {
    readonly id: string;
    /** Where they are signed in. */
    readonly session: string;
    readonly name: string;
    readonly email: string;
    readonly role: { readonly id: string; readonly label: string };
    readonly permissions: readonly Permission[];
    readonly assignments: NonNullable<Staff["assignments"]>;
    readonly accessRevision: string | undefined;
    readonly getsEmails: boolean;
    /** `null` until they have chosen one, and Studio then follows their browser. */
    readonly language: TextLanguage | null;
    readonly hasAuthenticator: boolean;
    /** The team has to use an authenticator app, and they have none yet. */
    readonly mustConnect: boolean;
    /** They develop the site on their own computer, where nobody has to prove anything. */
    readonly isDeveloper: boolean;
    /** They see Studio as somebody with `role` does, and can change nothing. */
    readonly isLooking: boolean;
  }
>()("@repo/staff/Member") {}

const readAssigned = rowsOf(
  Schema.Struct({
    directory: Schema.NullOr(Schema.String),
    role: Schema.NullOr(Schema.String),
    revision: Schema.String,
    all: Schema.BooleanFromBit,
  }),
);

/** A role edit must not pair the old permissions with the new access revision. */
const accessOf = Effect.fnUntraced(function* (id: string) {
  const roles = yield* readRoles;
  const { release } = yield* Call;
  const directories = directoriesOf(release.definition);
  const live = (yield* releaseIdentity("live"))?.number === release.number;
  if (live) yield* checkActiveScopes(release.definition);
  if (!directories.size || !live) return { roles, assignments: [], accessRevision: undefined };
  const { sql } = yield* Database;
  const assigned =
    yield* readAssigned(sql`SELECT DISTINCT directory, role, access_revision AS revision,
    target IS NULL AS "all" FROM staff_setup LEFT JOIN staff_assignments ON staff_id = ${id}`);
  const assignments = yield* Effect.forEach(
    assigned.flatMap(({ directory, role, ...one }) =>
      directory !== null && role !== null && directories.has(directory)
        ? [{ directory, role, ...one }]
        : [],
    ),
    Effect.fnUntraced(function* (one) {
      return { ...one, permissions: yield* permissionsOfRole(roles, one.role) };
    }),
  );
  return { roles, assignments, accessRevision: assigned[0]?.revision };
}, transaction);

const readRole = rowsOf(Schema.Struct({ role: Schema.String }));

/** A workflow can outlive the session that started it. Only the original member can authorize it. */
export const actionInitiator = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [member] = yield* readRole(sql`SELECT role FROM staff_users WHERE id = ${id}`);
  if (!member) return yield* staffRefusal("not_allowed", forStaff.said("member.gone"));
  const { roles, assignments, accessRevision } = yield* accessOf(id);
  return {
    id,
    role: member.role,
    assignments,
    accessRevision,
    permissions: yield* permissionsOfRole(roles, member.role),
  };
}, transaction);

/** Who is signed in with this browser, or `null`. It asks the database every time. */
export const readMember = Effect.gen(function* () {
  const { ask, language } = yield* Browser;
  const found = yield* ask((api, headers) => api.getSession({ headers, returnHeaders: true })).pipe(
    // Somebody ended the session at the same moment.
    Effect.catchTag("AuthRefused", () => Effect.succeed(null)),
  );
  if (!found) return null;
  const { user, session } = found;
  const { roles, assignments, accessRevision } = yield* accessOf(user.id);
  const hasAuthenticator = user.twoFactorEnabled ?? false;
  const isSafe = hasAuthenticator || session.forDeveloper;
  return Member.of({
    id: user.id,
    session: session.id,
    accessRevision,
    name: user.name,
    email: user.email,
    role: nameRole(roles, user.role, yield* readerFor(language)),
    permissions: yield* permissionsOfRole(roles, user.role),
    assignments,
    getsEmails: user.getsEmails,
    language: user.language ?? null,
    hasAuthenticator,
    mustConnect: !isSafe && (yield* isAppRequired),
    isDeveloper: session.forDeveloper,
    isLooking: false,
  });
}).pipe(onlyRefusals);

const readRevision = rowsOf(Schema.Struct({ revision: Schema.String }));

/** A review can call back after sign-out, even on a site without staff directories. */
export const reviewSession = Effect.gen(function* () {
  const member = Option.getOrUndefined(yield* Effect.serviceOption(Member));
  const { staff } = yield* Call;
  const denied = () => staffRefusal("not_allowed", forStaff.said("access.changed"));
  if (!member || member.isLooking || member.id !== staff?.id) return yield* denied();
  const { id, session, role, accessRevision } = member;
  const current = Effect.gen(function* () {
    const { sql } = yield* Database;
    const now = new Date(yield* Clock.currentTimeMillis).toISOString();
    const [found] = yield* readRevision(sql`SELECT access_revision AS revision FROM staff_setup
      JOIN staff_sessions s ON s.id = ${session} AND s.expiresAt > ${now}
      JOIN staff_users u ON u.id = s.userId
      WHERE u.id = ${id} AND u.role = ${role.id} AND u.email = ${member.email}
        AND coalesce(u.twoFactorEnabled, 0) = ${Number(member.hasAuthenticator)}
        AND (s.forDeveloper OR u.twoFactorEnabled OR NOT EXISTS (SELECT 1 FROM staff_app_required))`);
    if (!found) return yield* denied();
    return found.revision;
  });
  const revision = yield* current;
  if (accessRevision !== undefined && accessRevision !== revision) return yield* denied();
  const check = Effect.gen(function* () {
    if ((yield* current) !== revision) return yield* denied();
  }).pipe(onlyRefusals);
  return { id: session, revision, check };
});

/** A handler or a download can yield after it has read the last authorized row. */
export const checkDelivery = Effect.fnUntraced(function* (member: Member["Service"]) {
  const { id, session, accessRevision, role } = member;
  if (accessRevision === undefined) {
    const { release } = yield* Call;
    const live = yield* releaseIdentity("live");
    if (live && !scopeBindings(release.definition).size) {
      if (live.number === release.number) return;
      const current = yield* loadRelease(live.number);
      if (!scopeBindings(current.definition).size) return;
    }
    return yield* staffRefusal("condition", forStaff.said("access.changed"));
  }
  const { sql } = yield* Database;
  const sameRole = member.isLooking ? sql`1` : sql`u.role = ${role.id}`;
  const [current] = yield* sql`SELECT 1 FROM staff_setup
    JOIN staff_sessions s ON s.id = ${session}
    JOIN staff_users u ON u.id = s.userId
    WHERE access_revision = ${accessRevision} AND u.id = ${id} AND ${sameRole}`;
  if (!current) return yield* staffRefusal("condition", forStaff.said("access.changed"));
}, onlyRefusals);

/** The same person with the rights of another role, for an owner who wants to know what it sees. */
export const lookAs = Effect.fnUntraced(function* (member: Member["Service"], id: string) {
  if (!member.permissions.includes("staff.edit"))
    return yield* staffRefusal("not_allowed", forStaff.said("looking.notAllowed"));
  const roles = yield* readRoles;
  // Studio asks again who they are after this code, and then goes back to their own role.
  if (!roles.has(id)) return yield* staffRefusal("not_allowed", forStaff.said("role.gone"));
  return Member.of({
    ...member,
    role: nameRole(roles, id, yield* readerFor((yield* Browser).language)),
    permissions: yield* permissionsOfRole(roles, id),
    assignments: member.assignments.filter((one) => one.role === id),
    isLooking: true,
  });
}, onlyRefusals);

/** The same person, as the other modules know them. */
export const staffOf = (
  {
    id,
    name,
    email,
    role,
    permissions,
    assignments,
    hasAuthenticator,
    isDeveloper,
    isLooking,
  }: Member["Service"],
  language: TextLanguage,
  sentCode = false,
): Staff => ({
  id,
  name,
  email,
  role: role.id,
  ...(isLooking && { isLooking }),
  assignments,
  permissions,
  hasAuthenticator,
  passedSecondStep: sentCode || isDeveloper,
  language,
});

/** Who is signed in, for a request that isn't a call, such as one for a photo. */
export const readStaff = Effect.fnUntraced(function* (request: Request) {
  const browser = (yield* Browsers).open(request);
  const member = yield* readMember.pipe(Effect.provideService(Browser, browser));
  return member && !member.mustConnect ? staffOf(member, browser.language) : null;
});
