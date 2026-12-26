import {
  whichReleasePath,
  versionHeaderName,
  whichVersionHeaderName,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { DefinitionRefused, SiteCrashed } from "../errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";

const Answer = Schema.fromJsonString(Schema.Struct({ release: Schema.Int }));
const Refused = Schema.fromJsonString(
  Schema.Struct({ refused: Schema.String, release: Schema.Int }),
);

/**
 * The number of the release that gave an answer. For some seconds, a server can still have the site
 * from before, and that the Runtime refuses it says nothing about the one that is `wanted`.
 */
export const readRelease = Effect.fnUntraced(function* (
  { status, text }: { readonly status: number; readonly text: string },
  wanted?: number,
) {
  if (status === 422) {
    const { refused, release } = yield* Schema.decodeEffect(Refused)(text).pipe(
      Effect.mapError(() => new NotYet({ last: `HTTP ${status}` })),
    );
    if (wanted !== undefined && release !== wanted) return release;
    return yield* new DefinitionRefused({ reason: refused });
  }
  if (status !== 200) return yield* new NotYet({ last: `HTTP ${status}` });
  const { release } = yield* Schema.decodeEffect(Answer)(text).pipe(
    Effect.mapError(() => new NotYet({ last: "an answer that isn't Pakshi's" })),
  );
  return release;
});

/** What a page of the site answered. `version` is `null` if the site didn't say. */
export interface PageAnswer {
  readonly status: number;
  readonly version: string | null;
  readonly text: string;
}

/** Opens the pages at an address, and lets the site say which version of it answers. */
export const openPage =
  (url: string, headers: { readonly [name: string]: string } = {}) =>
  (path: string) =>
    askWorker(
      HttpClientRequest.get(url + path, { headers: { ...headers, [whichVersionHeaderName]: "1" } }),
    ).pipe(
      Effect.map(({ status, headers, text }): PageAnswer => ({
        status,
        version: headers[versionHeaderName.toLowerCase()] ?? null,
        text,
      })),
    );

interface Tested<E, R> {
  /** What the site calls the version that is tested. */
  readonly version: string;
  readonly release: number;
  /** Opens a page of that version, which visitors don't get yet. */
  readonly open: (path: string) => Effect.Effect<PageAnswer, E | NotYet, R>;
}

/** One can be bad luck. This many mean that the code doesn't work, and waiting won't help. */
const enoughCrashes = 8;

const countCrashes = (release: number) => {
  let crashes = 0;
  return (status: number) => {
    crashes += 1;
    return crashes < enoughCrashes
      ? new NotYet({ last: `HTTP ${status}` })
      : new SiteCrashed({ release });
  };
};

/**
 * Tests a version of the site before visitors get it: that it runs with its own release, and that
 * its home page opens. Any answer there is fine except a failure, because a site needs no page at
 * "/". An answer counts only if it names this version.
 */
export const testRelease = Effect.fn("testRelease")(function* <E, R>({
  version,
  release,
  open,
}: Tested<E, R>) {
  const releaseCrashed = countCrashes(release);
  yield* keepAsking(
    "The new version of the site",
    Effect.gen(function* () {
      const answer = yield* open(whichReleasePath);
      if (answer.status === 500) return yield* releaseCrashed(answer.status);
      const answered = yield* readRelease(answer, release);
      if (answered !== release) return yield* new NotYet({ last: `release ${answered}` });
    }),
  );

  const pageCrashed = countCrashes(release);
  yield* keepAsking(
    "The home page of the new version",
    Effect.gen(function* () {
      const answer = yield* open("/");
      if (answer.version !== version) return yield* new NotYet({ last: "another version" });
      if (answer.status >= 500) return yield* pageCrashed(answer.status);
    }),
  );
});

/**
 * For 10 to 15 seconds after a switch, and sometimes for a minute, a few of a hundred requests still
 * reach the version before. So it counts as gone only after 12 rounds without it, in five seconds.
 */
const asksAtOnce = 8;
const quietRounds = 12;

/** Waits until every visitor of an address gets the release. `false` if some may still not. */
export const waitEverywhere = Effect.fn("waitEverywhere")(function* (url: string, release: number) {
  const ask = Effect.flatMap(askWorker(HttpClientRequest.get(url + whichReleasePath)), (answer) =>
    readRelease(answer, release),
  );
  return yield* keepAsking(
    "The site",
    Effect.gen(function* () {
      const answers = yield* Effect.all(
        Array.from({ length: asksAtOnce }, () => ask),
        { concurrency: "unbounded" },
      );
      if (answers.some((answered) => answered !== release))
        return yield* new NotYet({ last: "another release" });
    }).pipe(Effect.repeat({ times: quietRounds - 1, schedule: Schedule.spaced("400 millis") })),
  ).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
});
