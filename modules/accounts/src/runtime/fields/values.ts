import {
  decode,
  filesIn,
  findFiles,
  readGiven,
  type Problem,
  type Reason,
  type Stored,
  type Values,
} from "@repo/fields";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Account } from "../../contract/index.ts";
import type { AccountFields } from "./kinds.ts";

/** The site's own fields as an account keeps them, also those that only another release knows. */
export const StoredFields: Schema.Codec<Stored, string> = Schema.fromJsonString(Schema.JsonObject);

/** What is wrong with each answer, for the page that asked. */
export type Faults = ReadonlyMap<string, Reason>;
export const faultsIn = (problems: readonly Problem[]): Faults =>
  new Map(problems.toReversed().map(({ field, reason }) => [field, reason]));

/** Reads what a form of Pakshi's own pages sent, with the files that came with it. */
export const readAnswered = Effect.fnUntraced(function* (
  fields: AccountFields,
  values: Values,
  files: readonly File[],
) {
  const call = yield* Call;
  const { stored, problems } = yield* readGiven(fields, values).pipe(
    Effect.provideService(Call, { ...call, files }),
    // A file that is refused is one of the problems, so only the database can fail here.
    Effect.orDie,
  );
  return { stored, faults: faultsIn(problems) };
});

/** The site's own fields as its code sees them. It leaves out the private ones. */
export const showValues = Effect.fnUntraced(function* (
  fields: AccountFields,
  all: readonly Stored[],
) {
  const open = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => field.private !== true),
  );
  const fileOf = yield* findFiles(all.flatMap((stored) => filesIn(open, stored)));
  const shown = { withPrivate: false, whole: true, fileOf };
  return all.map((stored): Account => decode(open, stored, shown));
});
