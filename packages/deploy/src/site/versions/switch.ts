import { versionHeaderName, whichVersionHeaderName } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import type { Account } from "../../cloudflare/account.ts";
import type { Cloudflare } from "../../cloudflare/client.ts";
import type { CloudflareFailure } from "../../cloudflare/errors.ts";
import { type Version, versionHeader } from "../../cloudflare/workers.ts";
import { Progress } from "../../progress.ts";
import { askWorker } from "../asking/keep-asking.ts";
import type { RuntimeClient } from "../asking/runtime-client.ts";
import { testRelease, waitEverywhere } from "../asking/test-release.ts";
import { NotActivated } from "../errors.ts";
import type { ClaimedWorker } from "../finding/claim.ts";
import { replaceLive, testBesideLive } from "./replace-live.ts";

/** Opens a page of one version, whoever else gets another. */
const openVersion =
  ({ name, url }: ClaimedWorker, { id }: Version) =>
  (path: string) =>
    askWorker(
      HttpClientRequest.get(url + path, {
        headers: { ...versionHeader(name, id), [whichVersionHeaderName]: "1" },
      }),
    ).pipe(
      Effect.map(({ status, headers, text }) => ({
        status,
        version: headers[versionHeaderName.toLowerCase()] ?? null,
        text,
      })),
    );

/**
 * Tests a version of the site at its real address, while no visitor gets it. Then visitors do, and
 * the Runtime follows. `false` if some of them can still get what was there before.
 */
export const switchTo = Effect.fn("switchTo")(function* (
  worker: ClaimedWorker,
  { version, release }: { readonly version: Version; readonly release: number },
  { activate }: Pick<RuntimeClient, "activate">,
  /** Makes what needs the code of the new version, before a visitor needs it. */
  connect: Effect.Effect<void, CloudflareFailure, Cloudflare | Account> = Effect.void,
) {
  const { url, label } = worker;
  const report = yield* Progress;
  yield* report(`Testing release ${release} before visitors get it`);
  yield* testBesideLive(
    worker,
    version,
    testRelease({ version: version.id, release, open: openVersion(worker, version) }).pipe(
      Effect.andThen(connect),
    ),
  );
  yield* report(`Switching visitors to release ${release}`);
  yield* replaceLive(worker, version);
  yield* activate(release).pipe(
    Effect.mapError(({ message }) => new NotActivated({ release, reason: message })),
  );
  // Until the new release is everywhere, visitors get the one before, which is no reason to wait.
  if (label) return false;
  // Before the first release there is only a placeholder, and nobody should see it from now on.
  yield* report("Waiting until the placeholder is gone everywhere");
  return yield* waitEverywhere(url, release);
});
