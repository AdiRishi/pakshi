import { handlerName, ownerOf } from "@repo/definition/wire";
import { encode, refuseProblems } from "@repo/fields";
import { Call, checkRights, Site, staffRefusal, toCsv, checkDownload } from "@repo/module/runtime";
import { directoriesOf } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { mayShowReferences } from "../reading/references.ts";
import { Collections } from "../schema/collections.ts";
import { columnsOf, sheetName, wordsIn } from "../studio/sheets/columns.ts";
import { forStaff } from "../texts/staff/index.ts";
import { referencesIn } from "../titles/references.ts";
import { titlesAndNames } from "../titles/title.ts";
import { showFields } from "./fill-in.ts";
import { staffForSite } from "./staff.ts";

const mostShown = 1000;
const readRows = Schema.decodeUnknownEffect(Schema.Array(Schema.JsonObject));

/** Asks the site for the rows of one of its reports, the first of them with `most`. */
const askForRows = Effect.fnUntraced(function* (name: string, most = Infinity) {
  const { staff, release } = yield* Call;
  const { handlers } = release.definition;
  const report = handlers.reports.find((one) => one.name === name);
  if (!report || !staff) return yield* staffRefusal("not_found", forStaff.said("report.gone"));
  yield* checkRights(staff, report.needs);
  const { extension, name: ownName } = ownerOf(name);
  const all = yield* (yield* Site)
    .run(handlerName("report", ownName, extension), { staff: staffForSite(staff) })
    .pipe(Effect.flatMap(readRows), Effect.orDie);

  // The site's files open for nobody, because it has no visitor here. Staff get addresses of their own.
  const scoped = directoriesOf(release.definition).size > 0;
  const unavailable = () => staffRefusal("not_allowed", forStaff.said("report.limited"));
  const rows = yield* Effect.forEach(
    scoped ? all : all.slice(0, most),
    Effect.fnUntraced(function* (row) {
      const { stored, problems } = yield* encode(report.columns, row);
      if (scoped && problems.some(({ reason }) => reason.is === "file gone"))
        return yield* unavailable();
      yield* Effect.orDie(refuseProblems(`the report ${name}`, problems));
      return stored;
    }),
  );
  // Removing a link cannot remove its contribution to another column or a report total.
  if (scoped) {
    const links = rows.flatMap((stored) => referencesIn(report.columns, stored));
    if (!(yield* mayShowReferences(links))) return yield* unavailable();
  }
  return {
    report,
    rows: rows.length > most ? rows.slice(0, most) : rows,
    isCut: all.length > most,
  };
});

export const runReport = Effect.fn("reports.run")(function* ({ name }: StaffInput<"reports.run">) {
  const { report, rows, isCut } = yield* askForRows(name, mostShown);
  const references = rows.flatMap((stored) => referencesIn(report.columns, stored));
  const { languages } = (yield* Call).release.definition;
  return {
    rows: yield* showFields(report.columns, rows),
    isCut,
    titles: yield* titlesAndNames(yield* Collections.forStaff, references, languages[0]),
  };
});

/** The same rows as a file for Excel, worked out again. */
export const exportReport = Effect.fn("reports.export")(function* ({
  name,
}: StaffInput<"reports.export">) {
  const { report, rows } = yield* askForRows(name);
  yield* checkDownload(rows.length);
  const columns = yield* columnsOf(report.columns, yield* wordsIn(report.columns, rows));
  return {
    name: yield* sheetName(report.label),
    csv: toCsv([
      columns.map(({ heading }) => heading),
      ...rows.map((stored) => columns.map(({ cell }) => cell(stored))),
    ]),
  };
});
