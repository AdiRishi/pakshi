import type { DurableObjectStorage, Fetcher } from "@cloudflare/workers-types";
import { describeIssue } from "@repo/definition/schema";
import { sha256 } from "@repo/definition/values";
import { findNamedRelease, nameRelease } from "@repo/kernel";
import { StoredDefinition } from "@repo/module/host";
import { log, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { bringUpToDate, goLive, prepareRelease } from "./releases.ts";

/** One look at the site costs a request to it, so there are at least so many milliseconds between two. */
const pause = 5_000;
/** While somebody still asked as the live release in this time, the site hasn't gone back. */
const recently = 30_000;
/** A deployment in steps gives some requests the new version and some the old one. */
const looksAtOnce = 5;

const decodeDefinition = Effect.fnUntraced(function* (text: string) {
  return yield* Schema.decodeEffect(StoredDefinition)(text).pipe(
    Effect.catchTag("SchemaError", ({ issue }) =>
      Effect.fail(
        new Refusal({
          code: "invalid",
          message: `This site doesn't fit its Runtime. ${describeIssue(issue)}`,
          fix: "Run `npx pakshi runtime` with the same version of `pakshi` as the site, and deploy it.",
        }),
      ),
    ),
  );
});

/** Its number, or `null` before the site has one. */
const liveNumber = nameRelease("live").pipe(
  Effect.map(({ number }) => number),
  Effect.catchTag("Refusal", () => Effect.succeed(null)),
);

type Services = Effect.Services<
  ReturnType<typeof goLive> | ReturnType<typeof prepareRelease> | typeof bringUpToDate
>;
const workerKey = "pakshi/worker";

interface Surroundings {
  readonly storage: Pick<DurableObjectStorage, "kv">;
  /** Cloudflare's ID of the version of this Worker. A local Runtime has none. */
  readonly worker: string | null;
  readonly site: Pick<Fetcher, "fetch">;
  readonly run: <A, E>(work: Effect.Effect<A, E, Services>) => Promise<A>;
  readonly waitUntil: (work: Promise<unknown>) => void;
}

/**
 * Finds the releases of a site that its owner deploys with a tool of their own, so no command says
 * which one is live. Every request of the site names the release that asks. One that nobody knows
 * brings its definition, and the database is made to fit. Which one is live, the site says through its
 * binding, because that always leads to what is deployed now.
 */
export function followSite({ site, storage, worker, run, waitUntil }: Surroundings) {
  const numbers = new Map<string, number>();
  const refused = new Map<string, { readonly at: number; readonly error: Refusal }>();
  const heard = new Map<number, number>();
  let looked = 0;
  let isOlder = false;
  let ready: Promise<void> | undefined;
  let turn: Promise<unknown> = Promise.resolve();

  /** Whether somebody asked as this release just now. */
  const isRecent = (number: number) => Date.now() - (heard.get(number) ?? 0) < recently;

  /** One after the other, because two can bring the same release. */
  function inTurn<A>(work: () => Promise<A>) {
    const next = turn.then(work, work);
    turn = next.catch(() => undefined);
    return next;
  }

  async function find(name: string) {
    const known = numbers.get(name) ?? (await run(findNamedRelease(name)));
    if (known !== null) numbers.set(name, known);
    return known;
  }

  /** Learns a release from its definition, as the site wrote it, and gives its number. */
  async function learn(text: string) {
    const name = await sha256(text);
    const known = await find(name);
    if (known !== null) return known;
    const before = refused.get(name);
    if (before && Date.now() - before.at < recently) throw before.error;
    try {
      const number = await run(
        Effect.flatMap(decodeDefinition(text), (definition) => prepareRelease(definition, name)),
      );
      numbers.set(name, number);
      return number;
    } catch (error) {
      if (error instanceof Refusal) refused.set(name, { at: Date.now(), error });
      throw error;
    }
  }

  async function askSite() {
    const response = await site.fetch("https://site/pakshi/definition", {
      signal: AbortSignal.timeout(10_000),
    });
    const isPakshis = response.headers.get("Content-Type") === "application/json";
    if (response.ok && isPakshis) return response.text();
    await response.body?.cancel();
    // An app that hasn't added Pakshi yet, or an empty page in its place.
    return null;
  }

  /** Finds out which release is live, and switches Studio, the jobs and the events to it. */
  async function look() {
    looked = Date.now();
    const live = await run(liveNumber);
    const newest = Math.max(live ?? 0, ...[...heard.keys()].filter(isRecent));
    let found: number | null = null;
    for (let asked = 0; asked < looksAtOnce; asked += 1) {
      const text = await askSite();
      if (text === null) return;
      found = Math.max(found ?? 0, await learn(text));
      if (found >= newest) break;
    }
    if (found === null || found === live) {
      isOlder = false;
      return;
    }
    if (live !== null && found < live) {
      const isStillThere = isRecent(live);
      const wasOlder = isOlder;
      isOlder = !isStillThere;
      // Some of Cloudflare's servers are behind for a moment, so one look isn't enough.
      if (isStillThere || !wasOlder) return;
    }
    isOlder = false;
    await run(goLive(found));
  }
  const lookNow = () =>
    inTurn(look).catch((error) =>
      run(log.error("Nobody knows which release of the site is live", error)),
    );

  /**
   * Another version of this Worker can have other settings, such as a key of a payment company or the
   * address of the site. Making the same release live again tells everybody whom that concerns.
   */
  async function begin() {
    await run(bringUpToDate);
    const { kv } = storage;
    const live = await run(liveNumber);
    if (worker === null || live === null || kv.get<string>(workerKey) === worker) return;
    await run(goLive(live));
    kv.put(workerKey, worker);
  }

  /** Looks after the answer, if the last time is long enough ago. */
  function lookSoon(after = pause) {
    if (Date.now() - looked >= after) waitUntil(lookNow());
  }

  return {
    /** Has to be over before anything else, for a Runtime that was just deployed. */
    ready: () =>
      (ready ??= begin().catch((error) => {
        ready = undefined;
        throw error;
      })),
    /** The number of the release that asks, or `null` if it has to bring its definition. */
    async numberOf(name: string) {
      const number = await find(name);
      if (number === null) return null;
      heard.set(number, Date.now());
      if ((await run(liveNumber)) !== number) lookSoon();
      return number;
    },
    /** The site brings a release. It becomes the live one only if the site's binding leads to it. */
    async introduce(text: string) {
      const number = await inTurn(() => learn(text));
      heard.set(number, Date.now());
      await lookNow();
    },
    lookSoon,
    /** For whoever can't go on without a live release. */
    async lookIfNone() {
      if (Date.now() - looked >= pause && (await run(liveNumber)) === null) await lookNow();
    },
  };
}
