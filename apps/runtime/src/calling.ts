import type { DurableObjectState } from "@cloudflare/workers-types";
import { syncUser, tokenIn } from "@repo/accounts/runtime";
import { onlyLooks } from "@repo/data/runtime";
import type { PressedBy } from "@repo/definition";
import { AppUserSchema } from "@repo/definition/schema";
import { findRelease, nameRelease } from "@repo/kernel";
import {
  Call,
  CurrentWork,
  type Database,
  note,
  Refusal,
  type Release,
  type Staff,
  type Visitor,
} from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { modeOf, Bindings, SiteObject } from "./bindings.ts";
import { atSimulatedTime } from "./simulation/clock.ts";

/** What Cloudflare says about this one event. */
export class Host extends Context.Service<
  Host,
  {
    readonly context: Pick<DurableObjectState, "waitUntil">;
    /** The release that the site's binding names, if a site asks. */
    readonly release: number | null;
    /** See `Call`. */
    readonly onlyReads: boolean;
  }
>()("@repo/runtime/Host") {}

interface Caller {
  /** Nobody is taken for the business by mistake, so everyone says it. `asStaff` is for staff. */
  readonly appUser?: string | null | undefined;
  readonly actor: Call["Service"]["actor"];
  /** With their session as the cookie has it. */
  readonly visitor?: Visitor | null;
  /** The same. Without it, it is the visitor's. */
  readonly browser?: Visitor | null;
  readonly staff?: Staff | null;
  readonly pressedBy?: PressedBy | null;
  readonly extension?: string | null;
  readonly files?: readonly File[];
  readonly run?: string | null;
  readonly rememberGuest?: () => void;
}

/** The releases that this object has read, by their number. Reading one again takes a while. */
export class Releases extends Context.Service<
  Releases,
  Map<number, { readonly release: Release; readonly preparedAt: number }>
>()("@repo/runtime/Releases") {}

const readRelease = Effect.fnUntraced(function* (asked: number | "live") {
  const releases = yield* Releases;
  const { number, prepared_at: preparedAt } = yield* nameRelease(asked);
  const known = releases.get(number);
  if (known?.preparedAt === preparedAt) return known.release;
  const release = yield* findRelease(number);
  // A prepared release can already receive calls through its own binding, before activation.
  if (Object.values(release.definition.collections).some((one) => one.staffScope !== undefined))
    return yield* new Refusal({
      code: "invalid",
      message:
        "This Runtime cannot serve or activate staffScope until it enforces assignments and supports staff review.",
    });
  releases.set(number, { release, preparedAt });
  return release;
});

const inTime = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Bindings, (bound) =>
    LOCAL_BUILD && modeOf(bound) === "local" ? atSimulatedTime(work) : work,
  );

const readUser = Schema.decodeUnknownSync(Schema.fromJsonString(AppUserSchema));

const readSession = Effect.fnUntraced(function* (visitor: Visitor, onlyReads: boolean) {
  // Nobody is signed in to a preview, whatever cookies somebody sends there.
  if (onlyReads) return { ...visitor, session: null, preview: null };
  if (visitor.session === null) return visitor;
  const key = (yield* SiteObject).key;
  return { ...visitor, session: tokenIn(visitor.session, key) };
});

/**
 * Runs something for one caller, with the release that they see. What it leaves for `after` starts
 * once it is done, and Cloudflare keeps the Worker alive for it.
 */
export const calling = <A, E, R>(
  {
    appUser,
    visitor = null,
    browser = visitor,
    staff = null,
    actor,
    pressedBy = null,
    extension = null,
    files = [],
    run = null,
    rememberGuest = () => {},
  }: Caller,
  work: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { context, release: asked, onlyReads } = yield* Host;
    const release = yield* readRelease(asked ?? "live");
    yield* note({ release: release.number });
    const later: Effect.Effect<void>[] = [];
    const inApp = release.definition.accounts?.join === "app";
    const here =
      browser && (yield* readSession(inApp ? { ...browser, session: null } : browser, onlyReads));
    const call: Call["Service"] = {
      after: (next) => void later.push(next),
      release,
      actor,
      visitor: visitor && here,
      browser: here,
      staff,
      pressedBy,
      extension,
      files,
      run,
      onlyReads,
      rememberGuest,
    };
    let signedIn = here;
    if (
      inApp &&
      appUser &&
      here &&
      visitor &&
      !onlyReads &&
      !(here.preview && (yield* Effect.provideService(onlyLooks, Call, call)))
    ) {
      const user = readUser(decodeURIComponent(appUser));
      const person = yield* Effect.provideService(syncUser(user), Call, call);
      signedIn = { ...here, session: person.id };
    }
    const result = yield* work.pipe(
      Effect.provideService(Call, { ...call, visitor: visitor && signedIn, browser: signedIn }),
    );
    const runLater = Effect.gen(function* () {
      // This work can leave some of its own, such as an email that it saves.
      while (later.length) yield* Effect.all(later.splice(0), { discard: true, concurrency: 4 });
    }).pipe(Effect.provideService(CurrentWork, yield* CurrentWork));
    // A test looks at the result at once, so nothing may still be on its way.
    if (modeOf(yield* Bindings) === "local") yield* runLater;
    else if (later.length) {
      const services = yield* Effect.context<Bindings | Database>();
      context.waitUntil(Effect.runPromiseWith(services)(inTime(runLater)));
    }
    return result;
  }).pipe(inTime);
