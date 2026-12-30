import { hasStaffScope } from "@repo/definition";
import { StoredDefinition } from "@repo/module/host";
import { Database, Refusal, type Release, rowsOf } from "@repo/module/runtime";
import { checkActiveScopes, checkScopeReview } from "@repo/staff/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Bindings, Versions } from "./bindings.ts";
import { requiresScope, staffScopeNeeded } from "./staff-scope.ts";

const Row = Schema.Struct({
  number: Schema.Int,
  prepared_at: Schema.Int,
  live_at: Schema.NullOr(Schema.Int),
  definition: Schema.String,
});
const readRows = rowsOf(Row);
const decode = Schema.decodeEffect(StoredDefinition);

export class Releases extends Context.Service<
  Releases,
  Map<number, { readonly release: Release; readonly text: string }>
>()("@repo/runtime/Releases") {}

const stored = Effect.fnUntraced(function* (number: number | null) {
  const { sql } = yield* Database;
  const [row] = yield* readRows(
    number === null
      ? sql`SELECT number, prepared_at, live_at, definition FROM pakshi_releases
      WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`
      : sql`SELECT number, prepared_at, live_at, definition FROM pakshi_releases WHERE number = ${number}`,
  );
  return row;
});

const read = Effect.fnUntraced(function* ({ number, definition: text }: typeof Row.Type) {
  const cache = yield* Releases;
  const known = cache.get(number);
  if (known?.text === text) return known.release;
  const definition = yield* decode(text).pipe(
    Effect.mapError(
      () =>
        new Refusal({
          code: "invalid",
          message: `This Runtime cannot read release ${number}. Deploy a compatible Runtime.`,
        }),
    ),
  );
  const release = { number, definition };
  cache.set(number, { release, text });
  return release;
});

export const reviewRuntime = Effect.gen(function* () {
  const { versionOf } = yield* Versions;
  const bound = yield* Bindings;
  return (release: number) => {
    const version = versionOf(release);
    return LOCAL_BUILD && version === "local" ? (bound.PAKSHI_VERSION ?? version) : version;
  };
});

const changed = () =>
  new Refusal({
    code: "condition",
    message: "The release or its Runtime changed. Try this release again.",
  });

export const selectRelease = Effect.fnUntraced(function* (asked: number | null) {
  const baseline = yield* stored(null);
  const current = asked === null || asked === baseline?.number;
  const selected = current ? baseline : yield* stored(asked);
  if (!selected)
    return yield* new Refusal({
      code: "not_found",
      message:
        asked === null
          ? "No release of this site is live yet. Deploy the website with Pakshi in it, and open this again."
          : `There is no release ${asked}.`,
    });
  const release = yield* read(selected);
  // A follower can replace an unfamiliar ordinary format only if neither side has restrictions.
  const before = current
    ? release
    : baseline &&
      (yield* read(baseline).pipe(
        Effect.catchTag("Refusal", (error) =>
          hasStaffScope(release.definition) || requiresScope(baseline.definition)
            ? Effect.fail(error)
            : Effect.undefined,
        ),
      ));
  yield* checkActiveScopes(before?.definition);
  const scoped =
    hasStaffScope(release.definition) || !!(before && hasStaffScope(before.definition));
  const versions = yield* Versions;
  const mapped = versions.versionOf(selected.number);
  const live = versions.live();
  const confirm = Effect.gen(function* () {
    if (
      live !== versions.live() ||
      mapped !== versions.versionOf(selected.number) ||
      !Equal.equals(baseline, yield* stored(null)) ||
      (!current && !Equal.equals(selected, yield* stored(selected.number)))
    )
      return yield* changed();
  });
  const confirmActivated = Effect.gen(function* () {
    const active = yield* stored(null);
    if (
      active?.number !== selected.number ||
      active.prepared_at !== selected.prepared_at ||
      active.definition !== selected.definition
    )
      return yield* changed();
  });
  return {
    release,
    before,
    scoped,
    current,
    pending: selected.live_at === null,
    mapped,
    live,
    confirm,
    confirmActivated,
  };
});

export type Selection = Effect.Success<ReturnType<typeof selectRelease>>;

export const checkRuntime = Effect.fnUntraced(function* (selection: Selection, switching: boolean) {
  const { scoped, release, mapped, live, confirm } = selection;
  if (!scoped) return null;
  const { own, staffScope } = yield* Versions;
  if (!staffScope?.drained || !mapped || (switching && mapped !== own))
    return yield* new Refusal({ code: "invalid", message: staffScopeNeeded });
  const names = new Set([mapped]);
  if (selection.before) names.add(live);
  names.delete(own);
  for (const name of names)
    if (!(yield* Effect.promise(() => staffScope.capable(name))))
      return yield* new Refusal({ code: "invalid", message: staffScopeNeeded });
  if (names.size) {
    yield* confirm;
    yield* checkActiveScopes(selection.before?.definition);
  }
  return (yield* reviewRuntime)(release.number);
});

export const checkDispatch = Effect.fnUntraced(function* (
  selection: Selection,
  attributed: boolean,
) {
  if (!selection.scoped) return;
  if (!selection.current && attributed)
    return yield* new Refusal({
      code: "not_allowed",
      message: "Staff actions must use the live release.",
    });
  const runtime = yield* checkRuntime(selection, false);
  if (selection.pending) yield* checkScopeReview(runtime);
});
