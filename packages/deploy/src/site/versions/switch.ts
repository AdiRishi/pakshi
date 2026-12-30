import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { type Version, versionHeader } from "../../cloudflare/workers.ts";
import { report } from "../../progress.ts";
import type { RuntimeClient } from "../asking/runtime-client.ts";
import { openPage, testRelease, waitEverywhere } from "../asking/test-release.ts";
import { NotActivated, SiteChanged, SiteSwitchUnconfirmed } from "../errors.ts";
import type { ClaimedWorker } from "../finding/claim.ts";
import { checkStillLive, replaceLive, testBesideLive } from "./replace-live.ts";

export const activateLive = Effect.fnUntraced(function* (
  site: Pick<ClaimedWorker, "name" | "live">,
  { activate }: Pick<RuntimeClient, "activate">,
  release: number,
) {
  // The deployments list can still show the previous version immediately after a switch.
  yield* checkStillLive(site).pipe(
    Effect.retry({
      while: (error) => error instanceof SiteChanged,
      times: 2,
      schedule: Schedule.spaced("500 millis"),
    }),
  );
  yield* activate(release).pipe(
    Effect.mapError((error) => {
      if (error._tag === "DefinitionRefused")
        return new NotActivated({ release, reason: error.activationMessage });
      const detail =
        error._tag === "NoAnswer" ? `The last result was ${error.last}.` : error.message;
      return new NotActivated({
        release,
        reason: `Pakshi couldn't confirm activation. ${detail} Run \`npx pakshi status\` before trying again.`,
      });
    }),
  );
});

/**
 * Tests a version of the site at its real address, while no visitor gets it. Then visitors do, and
 * the Runtime follows. `false` if some of them can still get what was there before.
 */
export const switchTo = Effect.fn("switchTo")(function* <E = never, R = never>(
  worker: ClaimedWorker,
  { version, release }: { readonly version: Version; readonly release: number },
  client: Pick<RuntimeClient, "activate">,
  /** What has to be there before a visitor gets it, and needs the code of the new version. */
  connect: Effect.Effect<void, E, R> = Effect.void,
) {
  const { url, label } = worker;
  yield* report(`Testing release ${release} before visitors get it`);
  yield* testBesideLive(
    worker,
    version,
    testRelease({
      version: version.id,
      release,
      // Whoever else asks gets another version.
      open: openPage(url, versionHeader(worker.name, version.id)),
    }).pipe(Effect.andThen(connect)),
  );
  yield* report(`Switching visitors to release ${release}`);
  yield* replaceLive(worker, version, { once: true }).pipe(
    Effect.catchTag("CloudflareError", (error) =>
      error.status === 0 || error.status >= 500 ? new SiteSwitchUnconfirmed(error) : error,
    ),
  );
  yield* activateLive({ name: worker.name, live: version }, client, release);
  // Until the new release is everywhere, visitors get the one before, which is no reason to wait.
  if (label) return false;
  // Before the first release there is only a placeholder, and nobody should see it from now on.
  yield* report("Waiting until the placeholder is gone everywhere");
  return yield* waitEverywhere(url, release);
});
