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

/** Opens a site that has visitors, and keeps deployments out until the scope closes. */
export const openLive = Effect.fnUntraced(function* <H extends Host>(
  target: Target,
  openHost: OpenHost<H>,
) {
  const { host, history, hold, output } = yield* openSession(target, openHost, "existing");
  const releases = yield* attempt(history.releases);
  const release = releases.findLast(({ status }) => status === "live");
  const installed = yield* output;
  if (!release || !installed)
    return yield* new DeploymentError({
      message: `The first deployment of ${target.name} did not finish. Deploy it again, or delete what exists with pakshi destroy.`,
    });
  const storage = yield* attempt(() => host.findStorage());
  if (!storage) return yield* databaseGone(host, installed);
  if (storage.databaseId !== installed.databaseId)
    return yield* new DeploymentError({
      message: `The last restore of ${target.name} did not finish. Run the same pakshi restore again.`,
    });
  if (releases.some(({ status }) => status === "pending"))
    return yield* new DeploymentError({
      message: `The last deployment of ${target.name} did not finish. Deploy it again first.`,
    });
  return { host, history, hold, release, installed };
});
