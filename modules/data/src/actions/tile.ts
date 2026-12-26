import { WireMoney } from "@repo/definition/schema";
import { handlerName, ownerOf } from "@repo/definition/wire";
import { Call, checkRights, Site, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { TileTarget } from "../contract/staff/records.ts";
import { forStaff } from "../texts/staff/index.ts";

const readAnswer = Schema.decodeUnknownEffect(
  Schema.Struct({ value: Schema.Union([Schema.Finite, WireMoney]), to: TileTarget }),
);

/** Asks the site for one of its numbers. */
export const runTile = Effect.fn("tiles.run")(function* ({ name }: StaffInput<"tiles.run">) {
  const { staff, release } = yield* Call;
  const tile = release.definition.handlers.tiles?.find((one) => one.name === name);
  if (!tile || !staff) return yield* staffRefusal("not_found", forStaff.said("tile.gone"));
  yield* checkRights(staff, tile.needs);
  const { extension, name: ownName } = ownerOf(name);
  return yield* (yield* Site)
    .run(handlerName("tile", ownName, extension), {
      staff: {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        permissions: staff.permissions,
      },
    })
    .pipe(Effect.flatMap(readAnswer), Effect.orDie);
});
