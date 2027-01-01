import type { DurableObjectState } from "@cloudflare/workers-types";
import { syncUser, tokenIn } from "@repo/accounts/runtime";
import { onlyLooks } from "@repo/data/runtime";
import type { PressedBy } from "@repo/definition";
import { AppUserSchema } from "@repo/definition/schema";
import {
  Call,
  CurrentWork,
  type Database,
  note,
  type Staff,
  type Visitor,
} from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { modeOf, Bindings, SiteObject } from "./bindings.ts";
import { checkDispatch, selectRelease, type Selection } from "./release-access.ts";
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
export const calling = <A, E, R>(caller: Caller, work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const selection = yield* selectRelease((yield* Host).release);
    return yield* withRelease(selection, caller, work);
  });

export const checkingRelease = <A, E, R>(selection: Selection, work: Effect.Effect<A, E, R>) =>
  withRelease(selection, { actor: "business" }, work, true);

const withRelease = <A, E, R>(
  selection: Selection,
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
  checking = false,
) =>
  Effect.gen(function* () {
    const { release } = selection;
    const { context, onlyReads: preview } = yield* Host;
    const onlyReads = preview || pressedBy?.selection !== undefined;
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
    const attributed = actor === "staff" || !!staff || !!pressedBy;
    if (!checking) yield* Effect.provideService(checkDispatch(selection, attributed), Call, call);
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
      if (attributed || selection.pending) yield* selection.confirm;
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
