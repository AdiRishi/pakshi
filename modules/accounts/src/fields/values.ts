import {
  decode,
  filesIn,
  findFiles,
  readGiven,
  type Problem,
  type Reason,
  Stored,
  type Values,
} from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { accountLinks } from "../people/references.ts";
import type { AccountFields } from "./kinds.ts";

/** The site's own fields as an account keeps them, also those that only another release knows. */
export const StoredFields = Schema.fromJsonString(Stored);

/** What is wrong with each answer, for the page that asked. */
export type Faults = ReadonlyMap<string, Reason>;
const faultsIn = (problems: readonly Problem[]): Faults =>
  new Map(problems.toReversed().map(({ field, reason }) => [field, reason]));

/** Reads what a form of Pakshi's own pages sent, with the files that came with it. */
export const readAnswered = Effect.fnUntraced(function* (
  fields: AccountFields,
  values: Values,
  files: readonly File[],
  before?: Stored,
) {
  const call = yield* Call;
  const { stored, problems, recheck } = yield* readGiven(
    fields,
    values,
    before ? "edit" : undefined,
  ).pipe(
    Effect.provideService(Call, { ...call, files }),
    // A file that is refused is one of the problems, so only the database can fail here.
    Effect.orDie,
  );
  return { stored, faults: faultsIn(before && recheck ? recheck(before) : problems) };
});

/** The site's own fields as its code sees them. It leaves out the private ones. */
export const showValues = Effect.fnUntraced(function* (
  fields: AccountFields,
  all: readonly Stored[],
  purpose?: "event",
) {
  const open = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => field.private !== true),
  );
  const fileOf = yield* findFiles(all.flatMap((stored) => filesIn(open, stored)));
  const canReference = purpose === "event" ? undefined : yield* accountLinks(open, all);
  const shown = { withPrivate: false, whole: true, fileOf, canReference };
  return all.map((stored) => decode(open, stored, shown));
});
