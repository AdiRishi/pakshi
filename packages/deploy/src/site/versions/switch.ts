import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { CloudflareError } from "../../cloudflare/errors.ts";
import { type Version, versionHeader } from "../../cloudflare/workers.ts";
import { report } from "../../progress.ts";
import { releaseStatus, type RuntimeClient } from "../asking/runtime-client.ts";
import { openPage, testRelease, waitEverywhere } from "../asking/test-release.ts";
import { NotActivated, SiteChanged, SiteSwitchUnconfirmed } from "../errors.ts";
import type { ClaimedWorker } from "../finding/claim.ts";
import { checkStillLive, replaceLive, testBesideLive } from "./replace-live.ts";
import { checkScopePin } from "./staff-scope.ts";

type Site = Pick<ClaimedWorker, "name" | "live" | "url">;
type Client = Pick<RuntimeClient, "activate" | "status">;

const switchUnconfirmed = ({ status }: CloudflareError) => status === 0 || status >= 500;

// The deployments list can still show the previous version immediately after a switch.
const waitForSwitch = (site: Site) =>
  checkStillLive(site).pipe(
    Effect.retry({
      while: (error) => error instanceof SiteChanged,
      times: 2,
      schedule: Schedule.spaced("500 millis"),
    }),
  );

const confirmLive = Effect.fnUntraced(
  function* (site: Site, client: Client, release: number) {
    yield* waitForSwitch(site);
    yield* testRelease({ version: site.live.id, release, open: openPage(site.url) });
    return releaseStatus(yield* client.status, release).active;
  },
  Effect.orElseSucceed(() => false),
);

const restoreVisitors = Effect.fnUntraced(
  function* (site: Site, client: Client, previous: ClaimedWorker) {
    const release = previous.label?.release;
    // A previous deployment may itself have stopped before activation.
    if (release === undefined) return null;
    const status = yield* client.status;
    if (!releaseStatus(status, release).active) return null;
    yield* checkScopePin(status, release);
    yield* replaceLive(site, previous.live, { once: true }).pipe(
      Effect.catchTag("CloudflareError", (error) =>
        switchUnconfirmed(error) ? Effect.void : error,
      ),
    );
    return (yield* confirmLive(previous, client, release)) ? release : null;
  },
  Effect.orElseSucceed(() => null),
);

export const activateLive = Effect.fnUntraced(function* (
  site: Site,
  client: Client,
  release: number,
  previous?: ClaimedWorker,
) {
  yield* waitForSwitch(site);
  const result = yield* Effect.result(client.activate(release));
  if (result._tag === "Success") return;
  const error = result.failure;
  if (error._tag === "DefinitionRefused") {
    const restored = previous ? yield* restoreVisitors(site, client, previous) : null;
    const outcome =
      restored === null
        ? "Run `npx pakshi status` after other deployments finish. If the deployment is unfinished, deploy a compatible build or run `npx pakshi rollback <release>`."
        : `Visitors are back on release ${restored}. Studio and background jobs stayed on that release.`;
    return yield* new NotActivated({
      release,
      reason: `The Runtime refused activation. ${error.reason} ${outcome}`,
    });
  }
  if (error._tag === "NoAnswer" && (yield* confirmLive(site, client, release))) return;
  const detail = error._tag === "NoAnswer" ? `The last result was ${error.last}.` : error.message;
  return yield* new NotActivated({
    release,
    reason: `Pakshi couldn't confirm activation. ${detail} Run \`npx pakshi status\` before trying again.`,
  });
});

/**
 * Tests a version of the site at its real address, while no visitor gets it. Then visitors do, and
 * the Runtime follows. `false` if some of them can still get what was there before.
 */
export const switchTo = Effect.fn("switchTo")(function* <E = never, R = never>(
  worker: ClaimedWorker,
  { version, release }: { readonly version: Version; readonly release: number },
  client: Client,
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
      switchUnconfirmed(error) ? new SiteSwitchUnconfirmed(error) : error,
    ),
  );
  yield* activateLive({ name: worker.name, live: version, url }, client, release, worker);
  // Until the new release is everywhere, visitors get the one before, which is no reason to wait.
  if (label) return false;
  // Before the first release there is only a placeholder, and nobody should see it from now on.
  yield* report("Waiting until the placeholder is gone everywhere");
  return yield* waitEverywhere(url, release);
});
