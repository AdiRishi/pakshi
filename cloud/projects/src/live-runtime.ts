import type { DeployerPurpose } from "@repo/definition/hosting";
import { orderHeaders } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { readBuild } from "./builds/store.ts";
import { lookAt } from "./deploy/look.ts";
import { closeDoors, keyFor, openRuntime } from "./deploy/runtime-client.ts";
import { ProjectRefused } from "./outcome.ts";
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

/** A link with which somebody becomes an owner in the project's Studio. */
export const linkForOwner = Effect.fn("linkForOwner")(function* (
  project: Project,
  { email, askedBy }: { readonly email: string; readonly askedBy: string },
) {
  return yield* (yield* openLive(project)).runtime.linkForOwner(email, askedBy);
});

/** A link with which somebody signs in on the project's site without a code. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (
  project: Project,
  email: string,
) {
  return yield* (yield* openLive(project)).runtime.linkForAccount(email);
});

/** What Pakshi has given up in a project. `null` if its Runtime couldn't say. */
export const findGivenUp = Effect.fn("findGivenUp")(function* (project: Project) {
  return { problems: yield* (yield* openLive(project)).runtime.problems };
});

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
 * files, and with the one for a restore it fills the database. `holder` is the account that gets it.
 */
export const openDoor = Effect.fn("openDoor")(function* (
  project: Project,
  purpose: DoorPurpose,
  holder: string,
) {
  const { runtime } = yield* lookAt(project);
  if (!runtime) return yield* notDeployed();
  const key = yield* keyFor(project, purpose, holder);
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
