import { handlerName } from "@repo/definition";
import { Call, Refusal, Site } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { Collections } from "../schema/collections.ts";
import { referencesIn } from "../titles/references.ts";
import { titlesOf } from "../titles/title.ts";
import { encode } from "../values/encode.ts";
import { refuseProblems } from "../values/problems.ts";
import { plainName } from "./actions.ts";
import { showFields } from "./fill-in.ts";

const mostRows = 1000;
const readRows = Schema.decodeUnknownEffect(Schema.Array(Schema.JsonObject));

/** Asks the site for the rows of one of its reports. */
export const runReport = Effect.fn("reports.run")(function* ({ name }: StaffInput<"reports.run">) {
  const { handlers, languages } = (yield* Call).release.definition;
  const report = handlers.reports.find((one) => one.name === name);
  if (!report)
    return yield* new Refusal({ code: "not_found", message: "This report isn't there any more." });
  const extension = name.includes("|") ? (name.split("|")[0] ?? null) : null;
  const all = yield* (yield* Site)
    .run(handlerName("report", plainName(name), extension), {})
    .pipe(Effect.flatMap(readRows), Effect.orDie);

  // The site's files open for nobody, because it has no visitor here. Staff get addresses of their own.
  const rows = yield* Effect.forEach(
    all.slice(0, mostRows),
    Effect.fnUntraced(function* (row) {
      const { stored, problems } = yield* encode(report.columns, row);
      yield* Effect.orDie(refuseProblems(`the report ${name}`, problems));
      return stored;
    }),
  );
  const references = rows.flatMap((stored) => referencesIn(report.columns, stored));
  return {
    rows: yield* showFields(report.columns, rows),
    isCut: all.length > mostRows,
    titles: yield* titlesOf(yield* (yield* Collections).all, references, languages[0]),
  };
});
