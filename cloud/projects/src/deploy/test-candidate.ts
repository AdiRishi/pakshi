import { whichReleasePath } from "@repo/definition/hosting";
import { readRelease, testRelease } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { findTags, type Script } from "../account/scripts.ts";
import { Later, ProjectRefused } from "../outcome.ts";
import { readSiteLabel, type SiteLabel } from "./labels.ts";
import type { RuntimeClient } from "./runtime-client.ts";
import { versionOf } from "./site-script.ts";

/** The words of an error. A whole page says nothing in one sentence. */
const wordsOf = (text: string) => (text.startsWith("<") ? "" : ` It said: ${text.slice(0, 300)}`);

/** Each look is a request to Cloudflare's API, and these answers come four times a second. */
const othersBeforeLook = 8;

/** Tests the site that no visitor gets yet. A refusal says what was wrong with it. */
export const testCandidate = Effect.fn("testCandidate")(function* (
  client: RuntimeClient,
  script: Script,
  label: SiteLabel,
) {
  const { release } = label;
  let last = "";
  let others = 0;
  const open = Effect.fnUntraced(function* (path: string) {
    const answer = yield* client.openCandidate(path);
    last = answer.text;
    if (answer.status !== 200) return answer;
    const isOurs =
      path === whichReleasePath
        ? (yield* readRelease(answer, release)) === release
        : answer.version === versionOf(label);
    if (isOurs) return answer;
    // A server that is behind catches up. A run that came later has put its own candidate here.
    others += 1;
    if (others % othersBeforeLook) return answer;
    if (readSiteLabel((yield* findTags(script)) ?? [])?.release !== release)
      return yield* new Later({
        reason: "Another deployment of this project started at the same time.",
      });
    return answer;
  });
  const refuse = (what: string) => () =>
    new ProjectRefused({
      isTried: true,
      reason: `${what} Visitors still get what was live before.${wordsOf(last)}`,
    });
  yield* testRelease({ version: versionOf(label), release, open }).pipe(
    Effect.catchTags({
      SiteCrashed: refuse("The new version of the site can't show its pages."),
      NoAnswer: refuse("The new version of the site didn't answer in time."),
    }),
  );
});
