import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

/** As in "#1d4ed8". `null` leaves a colour to Pakshi. */
export const ChosenColours = Schema.Struct({
  accent: Schema.NullOr(Schema.String),
  background: Schema.NullOr(Schema.String),
});

const staff = { area: "settings" } as const;

/** The look of the pages that Pakshi adds to a site, such as signing in and paying. */
export const ColourStaffCalls = calls(
  call("site.read_colours", { input: {}, output: ChosenColours, staff }),
  call("site.save_colours", { input: ChosenColours.fields, output: Schema.Null, staff }),
);
