import type { DurableObjectStorage, Fetcher } from "@cloudflare/workers-types";
import { describeIssue } from "@repo/definition/schema";
import { day, minute } from "@repo/definition/time";
import { sha256 } from "@repo/definition/values";
import { findNamedRelease, nameRelease, rememberAsked } from "@repo/kernel";
import { StoredDefinition } from "@repo/module/host";
import { log, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { bringUpToDate, goLive, prepareRelease } from "./releases.ts";

/**
 * One look asks the site so often. Cloudflare chooses a version for each question, as it does for each
 * visitor, so the answers show how many visitors have which one.
 */
const questions = 20;
/** Of these. Fewer would let Studio go back and forth while two versions share the visitors. */
const nearlyAll = 18;
/** Two looks have to agree before another release is live. */
const beforeSecondLook = 3_000;
const shortestPause = 5_000;
const longestPause = 5 * minute;
/** So long after somebody asked as another release than the live one, the Runtime goes on looking. */
const patience = 15 * minute;
/** A site that nobody visits can still have been deployed with other schedules. */
const longAgo = day;
/** While a release doesn't fit, not every visitor makes the Runtime try it again. */
const refusedFor = 30_000;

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
const lookingKey = "pakshi/looking";
const lookedKey = "pakshi/looked";

/** What the Runtime still wants to find out. It outlives the object, which ends when nobody comes. */
interface Looking {
  /** When somebody last asked as another release than the live one. */
  readonly otherAt: number | null;
  /** What the last look found, if that isn't live yet. */
  readonly candidate: number | null;
  readonly pause: number;
  readonly next: number;
}

interface Surroundings {
  readonly storage: Pick<DurableObjectStorage, "kv">;
  /** Cloudflare's ID of the version of this Worker. A local Runtime has none. */
  readonly worker: string | null;
  readonly site: Pick<Fetcher, "fetch">;
  readonly run: <A, E>(work: Effect.Effect<A, E, Services>) => Promise<A>;
  readonly waitUntil: (work: Promise<unknown>) => void;
  /** Calls `wake` then, or earlier. */
  readonly wakeAt: (time: number) => void;
}

/**
 * Finds the releases of a site that its owner deploys with a tool of their own, so no command says
 * which one is live. Every request of the site names the release that asks. One that nobody knows
 * brings its definition, and the database is made to fit. The live one is what the Runtime's binding
 * to the site leads to nearly every time, because a visitor can also have come to a version that
 * somebody only tries.
 */
export function followSite({ site, storage, worker, run, waitUntil, wakeAt }: Surroundings) {
  const { kv } = storage;
  /** The number of each release, and when the database last heard that somebody asks as it. */
  const known = new Map<string, { readonly number: number; readonly noted: number }>();
  const learning = new Map<string, Promise<number>>();
  const refused = new Map<string, { readonly at: number; readonly error: Refusal }>();
  /** Everybody that asked as another release than the live one since the Runtime began to look. */
  const others = new Set<number>();
  let live: number | null | undefined;
  let refusedActivation: number | undefined;
  let looking = kv.get<Looking>(lookingKey) ?? null;
  let looked = kv.get<number>(lookedKey) ?? 0;
  let look: Promise<void> | undefined;
  let ready: Promise<void> | undefined;
  let turn: Promise<unknown> = Promise.resolve();

  /** One after the other, because each changes the tables. */
  function inTurn<A>(work: () => Promise<A>) {
    const next = turn.then(work, work);
    turn = next.catch(() => undefined);
    return next;
  }
  const findLive = async () => (live ??= await run(liveNumber));

  /** `null` for one that nobody knows, or that was forgotten since. */
  async function find(name: string) {
    const before = known.get(name);
    if (before && Date.now() - before.noted < day) return before.number;
    const number = await run(
      Effect.tap(findNamedRelease(name), (found) =>
        found === null ? Effect.void : rememberAsked(found),
      ),
    );
    if (number === null) known.delete(name);
    else known.set(name, { number, noted: Date.now() });
    return number;
  }

  async function prepare(name: string, text: string) {
    const number = await find(name);
    if (number !== null) return number;
    const before = refused.get(name);
    if (before && Date.now() - before.at < refusedFor) throw before.error;
    try {
      const added = await run(
        Effect.flatMap(decodeDefinition(text), (definition) => prepareRelease(definition, name)),
      );
      known.set(name, { number: added, noted: Date.now() });
      return added;
    } catch (error) {
      if (error instanceof Refusal) {
        refused.set(name, { at: Date.now(), error });
        await run(log.error("A new release of the site doesn't fit", error));
      }
      throw error;
    }
  }

  /** Learns a release from its definition, as the site wrote it. All who bring the same wait together. */
  async function learn(text: string) {
    const name = await sha256(text);
    const already = learning.get(name) ?? inTurn(() => prepare(name, text));
    learning.set(name, already);
    return already.finally(() => learning.delete(name));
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

  /** The definition that nearly all visitors get, or `null` if there is none. */
  async function findMost(first: string | null) {
    const more = await Promise.all(Array.from({ length: questions - 1 }, askSite));
    const times = Map.groupBy([first, ...more], (text) => text);
    for (const [text, { length }] of times) if (length >= nearlyAll) return text;
    return null;
  }

  async function makeLive(number: number) {
    try {
      await inTurn(() => run(goLive(number)));
    } catch (error) {
      if (error instanceof Refusal && refusedActivation !== number) {
        refusedActivation = number;
        await run(
          log.error(
            "The site could not go live. Check /pakshi/release on the candidate site for repair instructions.",
            error,
          ),
        );
      }
      throw error;
    }
    refusedActivation = undefined;
    live = number;
    if (worker !== null) kv.put(workerKey, worker);
  }

  function goOn(next: Looking | null) {
    looking = next;
    if (next) {
      kv.put(lookingKey, next);
      wakeAt(next.next);
    } else {
      kv.delete(lookingKey);
      others.clear();
    }
  }

  /** Looks once, and says what is left to find out. */
  async function lookOnce(): Promise<Looking | null> {
    const now = await findLive();
    const first = await askSite();
    if (now === null) {
      if (first !== null) await makeLive(await learn(first));
      return null;
    }
    const wasOpen = looking;
    if (!wasOpen && first !== null && (await find(await sha256(first))) === now) return null;
    const most = await findMost(first);
    const found = most === null ? null : await learn(most);
    if (found !== null && found !== now) {
      if (wasOpen?.candidate === found) {
        await makeLive(found);
        return null;
      }
      const { otherAt, pause } = looking ?? { otherAt: null, pause: shortestPause };
      return { otherAt, pause, candidate: found, next: Date.now() + beforeSecondLook };
    }
    return goOnLater();
  }

  /** The next look, as long as somebody asks as another release. */
  function goOnLater(): Looking | null {
    const { otherAt = null, pause = shortestPause } = looking ?? {};
    if (otherAt === null || Date.now() - otherAt > patience) return null;
    const next = Date.now() + pause;
    return { otherAt, candidate: null, pause: Math.min(pause * 2, longestPause), next };
  }

  /** Everybody who asks while a look is under way waits for the same one. */
  const lookNow = () =>
    (look ??= lookOnce()
      .catch(async (error) => {
        if (!(error instanceof Refusal))
          await run(log.error("Nobody knows which release of the site is live", error));
        return goOnLater();
      })
      .then(goOn)
      .finally(() => {
        looked = Date.now();
        kv.put(lookedKey, looked);
        look = undefined;
      }));

  /** Somebody asked as this release. If it isn't the live one, the site may have changed. */
  async function hear(number: number) {
    if ((await findLive()) === number) return;
    const at = Date.now();
    if (looking && others.has(number)) {
      looking = { ...looking, otherAt: at };
      return;
    }
    others.add(number);
    // If the object ends during this look, its alarm brings it back.
    goOn({ otherAt: at, candidate: null, pause: shortestPause, next: at });
    waitUntil(lookNow());
  }

  /**
   * Another version of this Worker can have other settings, such as a key of a payment company or the
   * address of the site. Making the same release live again tells everybody whom that concerns.
   */
  async function begin() {
    const { isReadable } = await run(bringUpToDate);
    const now = await findLive();
    if (isReadable && worker !== null && now !== null && kv.get<string>(workerKey) !== worker)
      await makeLive(now);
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
      if (number !== null) await hear(number);
      return number;
    },
    /** The site brings a release. It becomes the live one only if the site's binding leads to it. */
    async introduce(text: string) {
      const number = await learn(text);
      if ((await findLive()) === null) await lookNow();
      await hear(number);
    },
    /** For whoever opens Studio, or asks which release is live. Without one they have to wait. */
    async lookForStaff() {
      if (Date.now() - looked < shortestPause) return;
      if ((await findLive()) === null) await lookNow();
      else waitUntil(lookNow());
    },
    /** Looks if it is time for that, and says when to come again. */
    async wake() {
      if (Date.now() >= (looking?.next ?? looked + longAgo)) await lookNow();
      return looking?.next ?? Infinity;
    },
  };
}
