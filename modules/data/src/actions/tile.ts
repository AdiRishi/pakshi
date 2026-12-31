import { permissionOn } from "@repo/definition";
import { WireMoney } from "@repo/definition/schema";
import { handlerName, ownerOf } from "@repo/definition/wire";
import {
  Call,
  checkRights,
  log,
  mayDo,
  mayWork,
  seesAmounts,
  Site,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { TileTarget } from "../contract/staff/records.ts";
import { mayShowReferences } from "../reading/references.ts";
import { Collections } from "../schema/collections.ts";
import { filtersFor } from "../studio/columns.ts";
import { isForStaff } from "../studio/find.ts";
import { forStaff } from "../texts/staff/index.ts";
import { staffForSite } from "./staff.ts";

const readAnswer = Schema.decodeUnknownEffect(
  Schema.Struct({ value: Schema.Union([Schema.Finite, WireMoney]), to: TileTarget }),
);

/** The other parts of Home are there at once, so somebody reads them and then looks here again. */
const patience = "10 seconds";

/** A destination that they can't open, or that can't show only what is counted, is no link. */
const linkFor = Effect.fnUntraced(function* (to: typeof TileTarget.Type) {
  if (to === null) return null;
  const call = yield* Call;
  if ("page" in to) {
    const page = call.release.definition.handlers.pages?.find(({ name }) => name === to.page);
    return page && mayDo(call.staff, page.needs) ? to : null;
  }
  if ("report" in to) {
    const { reports } = call.release.definition.handlers;
    const report = reports.find(({ name }) => name === to.report);
    return report && mayDo(call.staff, report.needs) ? to : null;
  }
  const collection = (yield* Collections.forStaff).get(to.collection);
  if (!collection || !isForStaff(collection)) return null;
  const filters = filtersFor(collection, seesAmounts(call));
  const directory = collection.staffScope?.directory;
  if (!mayWork(call.staff, permissionOn(collection.name, "read"), directory)) return null;
  if (Object.keys(to.where).some((name) => !filters.includes(name))) return null;
  const references = Object.entries(to.where).flatMap(([name, value]) => {
    const field = collection.fields.get(name)?.field;
    return field?.kind === "reference"
      ? [value].flat().map((id) => ({ to: field.to, id: String(id) }))
      : [];
  });
  return (yield* mayShowReferences(references, collection)) ? to : null;
});

/** Asks the site for one of its numbers. */
export const runTile = Effect.fn("tiles.run")(function* ({ name }: StaffInput<"tiles.run">) {
  const { staff, release } = yield* Call;
  const tile = release.definition.handlers.tiles?.find((one) => one.name === name);
  if (!tile || !staff) return yield* staffRefusal("not_found", forStaff.said("tile.gone"));
  yield* checkRights(staff, tile.needs);
  const { extension, name: ownName } = ownerOf(name);
  const { value, to } = yield* (yield* Site)
    .run(handlerName("tile", ownName, extension), { staff: staffForSite(staff) })
    .pipe(
      Effect.flatMap(readAnswer),
      Effect.orDie,
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () =>
          log
            .error(
              "A number of the site took too long",
              new Error(`The tile ${name} took more than ${patience}.`),
            )
            .pipe(Effect.andThen(staffRefusal("too_many", forStaff.said("tile.slow")))),
      }),
    );
  return { value, to: yield* linkFor(to) };
});
