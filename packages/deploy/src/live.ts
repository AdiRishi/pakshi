import * as Effect from "effect/Effect";

import { attempt, DeploymentError } from "./attempt.ts";
import type { Host, OpenHost, Storage } from "./host.ts";
import { openSession } from "./session.ts";
import type { Target } from "./target.ts";

/** Cloudflare only answers HTTP 500 for a database that somebody has deleted. */
export const databaseGone = (host: Host, { databaseId }: Pick<Storage, "databaseId">) =>
  new DeploymentError({
    message: `Somebody has deleted the site's database. Cloudflare can bring it back for seven days. ${host.undelete(databaseId)}`,
  });

export const unfinishedRestore = (name: string) =>
  new DeploymentError({
    message: `The last restore of ${name} did not finish. Run the same pakshi restore again.`,
  });

/** Says why a backup can't go into this site. */
export function hasData(
  name: string,
  { restoring, live }: { restoring: string | undefined; live: boolean },
) {
  if (restoring)
    return new DeploymentError({
      message: `The restore of another backup into ${name} did not finish. Run that one again, or delete what exists with pakshi destroy.`,
    });
  return new DeploymentError({
    message: `${name} has data, and a restore never overwrites any. Nothing was changed. ${
      live
        ? "To look at the backup beside the site, restore it under another --name with --simulate-email, so that the copy sends no real email."
        : "If this is a first deployment that did not finish, delete it with pakshi destroy. Otherwise choose another --name."
    } See pnpm exec pakshi docs recover-a-site.`,
  });
}

/** Opens a site that has visitors, and keeps deployments out until the scope closes. */
export const openLive = Effect.fnUntraced(function* <H extends Host>(
  target: Target,
  openHost: OpenHost<H>,
) {
  const { host, history, hold, output } = yield* openSession(target, openHost, "existing");
  const releases = yield* attempt(history.releases);
  const release = releases.findLast(({ status }) => status === "live");
  const installed = yield* output;
  if ((!release || !installed) && (yield* attempt(history.settings))?.restoring)
    return yield* unfinishedRestore(target.name);
  if (!release || !installed)
    return yield* new DeploymentError({
      message: `The first deployment of ${target.name} did not finish. Deploy it again, or delete what exists with pakshi destroy.`,
    });
  const storage = yield* attempt(() => host.findStorage());
  if (!storage) return yield* databaseGone(host, installed);
  if (storage.databaseId !== installed.databaseId) return yield* unfinishedRestore(target.name);
  if (releases.some(({ status }) => status === "pending"))
    return yield* new DeploymentError({
      message: `The last deployment of ${target.name} did not finish. Deploy it again first.`,
    });
  return { host, history, hold, release, installed };
});
