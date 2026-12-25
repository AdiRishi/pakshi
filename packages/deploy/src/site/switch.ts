import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import type { Account } from "../cloudflare/account.ts";
import type { Cloudflare } from "../cloudflare/client.ts";
import type { CloudflareFailure } from "../cloudflare/errors.ts";
import { type Version, versionHeader } from "../cloudflare/workers.ts";
import { Progress } from "../progress.ts";
import type { ClaimedWorker } from "./claim.ts";
import { NotActivated, SiteCrashed } from "./errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";
import { replaceLive, testBesideLive } from "./replace-live.ts";
import type { RuntimeClient } from "./runtime-client.ts";

/** The site passes this on to the Runtime, which answers with the props of the site's binding. */
export const releasePath = "/pakshi/release";
const Answer = Schema.fromJsonString(Schema.Struct({ release: Schema.Int }));

/** The number of the release that gave an answer. */
export const readRelease = Effect.fnUntraced(function* ({
  status,
  text,
}: {
  readonly status: number;
  readonly text: string;
}) {
  if (status !== 200) return yield* new NotYet({ last: `HTTP ${status}` });
  const { release } = yield* Schema.decodeEffect(Answer)(text).pipe(
    Effect.mapError(() => new NotYet({ last: "an answer that isn't Pakshi's" })),
  );
  return release;
});

/** Cloudflare's servers take turns, and one that is behind answers sooner or later. */
const enoughInARow = 20;

const askRelease = (url: string, headers: { readonly [name: string]: string } = {}) =>
  Effect.flatMap(askWorker(HttpClientRequest.get(url + releasePath, { headers })), readRelease);

/** One can be bad luck. This many mean that the code doesn't work, and waiting won't help. */
const enoughCrashes = 8;

/** Asks one version of the site, or whatever visitors get, until it is the release. */
const waitForRelease = (
  who: string,
  {
    url,
    release,
    headers = {},
  }: {
    readonly url: string;
    readonly release: number;
    readonly headers?: { readonly [name: string]: string };
  },
) => {
  let crashes = 0;
  return keepAsking(
    who,
    Effect.gen(function* () {
      const answered = yield* askRelease(url, headers).pipe(
        Effect.catchTag("NotYet", (error) => {
          if (error.last === "HTTP 500") crashes += 1;
          return Effect.fail(crashes < enoughCrashes ? error : new SiteCrashed({ release }));
        }),
      );
      if (answered !== release) return yield* new NotYet({ last: `release ${answered}` });
    }),
  );
};

/**
 * Opens the home page of a version. Any answer is fine except a failure, because a site needs no
 * page at "/". An answer counts only if it names this version.
 */
const checkHomePage = Effect.fnUntraced(function* (
  { name, url }: ClaimedWorker,
  version: Version,
  release: number,
) {
  const headers = { ...versionHeader(name, version.id), "Pakshi-Which-Version": "1" };
  let failures = 0;
  yield* keepAsking(
    "The home page of the new version",
    Effect.gen(function* () {
      const { status, headers: answered } = yield* askWorker(
        HttpClientRequest.get(url, { headers }),
      );
      if (answered["pakshi-version"] !== version.id)
        return yield* new NotYet({ last: "another version" });
      if (status < 500) return;
      failures += 1;
      if (failures >= enoughCrashes) return yield* new SiteCrashed({ release });
      return yield* new NotYet({ last: `HTTP ${status}` });
    }),
  );
});

/**
 * Tests a version of the site at its real address, while no visitor gets it. Then every visitor
 * does, and the Runtime follows.
 */
export const switchTo = Effect.fn("switchTo")(function* (
  worker: ClaimedWorker,
  { version, release }: { readonly version: Version; readonly release: number },
  { activate }: Pick<RuntimeClient, "activate">,
  /** Makes what needs the code of the new version, before a visitor needs it. */
  connect: Effect.Effect<void, CloudflareFailure, Cloudflare | Account> = Effect.void,
) {
  const { name, url, label } = worker;
  const report = yield* Progress;
  yield* report(`Testing release ${release} before visitors get it`);
  yield* testBesideLive(
    worker,
    version,
    waitForRelease("The new version of the site", {
      url,
      release,
      headers: versionHeader(name, version.id),
    }).pipe(Effect.andThen(checkHomePage(worker, version, release)), Effect.andThen(connect)),
  );
  yield* report(`Switching visitors to release ${release}`);
  yield* replaceLive(worker, version);
  yield* activate(release).pipe(
    Effect.mapError(({ message }) => new NotActivated({ release, reason: message })),
  );
  if (label) return;
  // Before the first release there is only a placeholder, and nobody should see it from now on.
  yield* report("Waiting until the placeholder is gone everywhere");
  yield* keepAsking(
    "The site",
    Effect.gen(function* () {
      if ((yield* askRelease(url)) !== release)
        return yield* new NotYet({ last: "another release" });
      yield* Effect.sleep("150 millis");
    }).pipe(Effect.repeat({ times: enoughInARow })),
  ).pipe(Effect.ignore);
});
