import type { Succession } from "@repo/definition/deployment-api";
import type { DeployerPurpose } from "@repo/definition/hosting";
import { orderHeaders } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject } from "./account/bucket.ts";
import { folderOf, readBuild } from "./builds/store.ts";
import { lookAt } from "./deploy/look.ts";
import { closeDoors, keyFor, openRuntime } from "./deploy/runtime-client.ts";
import { checkLease, holding } from "./lease.ts";
import { ProjectRefused, refuseForToken, tokenProblems } from "./outcome.ts";
import { type Project, studioAddress } from "./platform.ts";

const notDeployed = () =>
  new ProjectRefused({
    reason: "Deploy the site first. It has no Studio and no data before that.",
  });

/**
 * What a project has once it was deployed. `site` is `null` while it is offline. `runtime` is the
 * version that visitors get, and `open` gives one by name.
 */
export const openLive = Effect.fn("openLive")(function* (project: Project) {
  const { site, runtime } = yield* lookAt(project);
  if (!runtime) return yield* notDeployed();
  const open = yield* openRuntime(project);
  return { site, runtime: open(), open };
});

const confirmAccess = Effect.fnUntraced(function* (
  project: Project,
  authorize: () => Promise<boolean>,
) {
  yield* checkLease(project);
  if (!(yield* Effect.promise(() => authorize())))
    return yield* new ProjectRefused({ reason: "Site access changed. Load the page again." });
});

/** A project can change hands before its first deployment. */
export const advanceOwnership = (
  project: Project,
  ownership: number,
  reserve: () => Promise<boolean>,
) =>
  holding(
    project,
    Effect.gen(function* () {
      const { runtime, mark } = yield* lookAt(project);
      yield* confirmAccess(project, reserve);
      if (runtime) {
        const open = yield* openRuntime(project);
        yield* open().advanceOwnership({ studio: yield* studioAddress(project), ownership });
      } else if (mark?.release) return yield* notDeployed();
      return { synchronized: !!runtime };
    }),
  );

// A console restore can lose both the active case number and an objection still on its way to Studio.
const studioCase = (project: Project, ownership: number) =>
  jsonObject(
    `${folderOf(project)}succession/${ownership}`,
    Schema.Struct({
      id: Schema.String,
      state: Schema.Literals(["open", "freezing", "frozen"]),
    }),
  );

const disputed = () =>
  new ProjectRefused({
    reason: "An objection froze Studio recovery. Contact the installation administrator.",
  });

export const succession = (
  project: Project,
  request: typeof Succession.Type,
  authorize: () => Promise<boolean>,
) =>
  holding(
    project,
    Effect.gen(function* () {
      const { runtime, site } = yield* openLive(project);
      if (!site) return yield* notDeployed();
      const studio = yield* studioAddress(project);
      const { id, ownership, decision } = request;
      const record = studioCase(project, ownership);
      const previous = yield* record.read;
      if (decision.kind === "request") yield* runtime.advanceOwnership({ studio, ownership });
      yield* confirmAccess(project, authorize);
      if (previous && previous.state !== "open") {
        if (previous.state === "freezing") {
          yield* runtime.succession(studio, {
            id: previous.id,
            ownership,
            decision: { kind: "object" },
          });
          yield* record.write({ id: previous.id, state: "frozen" });
        }
        if (decision.kind === "request") return yield* disputed();
        return { result: { state: "frozen" } } as const;
      }
      if (decision.kind === "request") {
        // A fresh reservation requires an empty console record. Studio can still veto cancellation.
        if (previous && previous.id !== id) {
          const old = yield* runtime.succession(studio, {
            id: previous.id,
            ownership,
            decision: { kind: "cancel" },
          });
          if (old.state === "frozen") {
            yield* record.write({ id: previous.id, state: "frozen" });
            return yield* disputed();
          }
        }
        yield* record.write({ id, state: "open" });
      } else if (previous && previous.id !== id) {
        return { result: { state: "absent" } } as const;
      } else if (decision.kind === "object") {
        yield* record.write({ id, state: "freezing" });
      }
      const result = yield* runtime.succession(studio, request);
      if (result.state === "frozen" || decision.kind === "object")
        yield* record.write({ id, state: "frozen" });
      return { result };
    }),
  );

export const inviteFirstOwner = (
  project: Project,
  {
    ownership,
    email,
    replace,
  }: {
    readonly ownership: number;
    readonly email: string;
    readonly replace: string | null;
  },
  authorize: () => Promise<boolean>,
) =>
  holding(
    project,
    Effect.gen(function* () {
      const { runtime, site } = yield* openLive(project);
      if (!site) return yield* notDeployed();
      const hosted = { studio: yield* studioAddress(project), ownership };
      yield* runtime.advanceOwnership(hosted);
      yield* confirmAccess(project, authorize);
      const invitation = yield* runtime.inviteFirstOwner({ hosted, email, replace });
      if (invitation.status === "handoff")
        return yield* new ProjectRefused({ reason: "Hosted Studio invitations require email." });
      return { invitation };
    }),
  );

/** A link with which somebody signs in on the project's site without a code. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (
  project: Project,
  email: string,
) {
  return yield* (yield* openLive(project)).runtime.linkForAccount(email);
});

/** What Pakshi has given up in a project. `null` if its Runtime couldn't say. */
export const findGivenUp = Effect.fn("findGivenUp")(
  function* (project: Project) {
    return { problems: yield* (yield* openLive(project)).runtime.problems };
  },
  // The console asks for this beside the log, and a failure here would hide what that says.
  Effect.catchTag(tokenProblems, refuseForToken),
);

/** Which saved values a build would leave behind that the project has. It changes nothing. */
export const findLeftBehind = Effect.fn("findLeftBehind")(function* (
  project: Project,
  build: string,
) {
  const { definition } = yield* readBuild(project, build);
  const open = yield* openRuntime(project);
  return { leftBehind: yield* open().leftBehind(definition) };
});

/** Gives the site another key for what it signs. Everybody has to sign in again. */
export const renewKey = Effect.fn("renewKey")(function* (project: Project) {
  yield* (yield* openLive(project)).runtime.renewKey({ duringRewind: false });
  return {};
});

export type DoorPurpose = Exclude<DeployerPurpose, "everything">;

/**
 * Where the project's Runtime is, and the headers with which it takes orders for one purpose, for 15
 * minutes. A command that takes longer asks again after 10. With the key for a backup it reads the
 * files, and with the one for a restore it fills the database.
 */
export const openDoor = Effect.fn("openDoor")(function* (
  project: Project,
  purpose: DoorPurpose,
  holders: readonly string[],
) {
  const { runtime } = yield* lookAt(project);
  if (!runtime) return yield* notDeployed();
  const key = yield* keyFor(project, purpose, holders);
  return { url: yield* studioAddress(project), headers: orderHeaders(key) };
});

/**
 * Leaves people who were removed no way into a project: the keys that they have got end, and they go
 * from its staff. Says whether the site still has an owner, and who there may be them with another
 * address. It is safe to repeat.
 */
export const removePeople = Effect.fn("removePeople")(function* (
  project: Project,
  {
    accounts,
    emails,
  }: { readonly accounts: readonly string[]; readonly emails: readonly string[] },
) {
  yield* closeDoors(project, accounts);
  const open = yield* openRuntime(project);
  const nobody = { removed: [], hasOwner: true, staying: [] };
  // Only a project that doesn't answer costs a look at Cloudflare. It may never have had a Runtime.
  return yield* open()
    .removeStaff(emails)
    .pipe(
      Effect.catchTag("NoAnswer", (error) =>
        Effect.flatMap(lookAt(project), ({ runtime }) =>
          runtime ? Effect.fail(error) : Effect.succeed(nobody),
        ),
      ),
    );
});
