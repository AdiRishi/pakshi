import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { lookOf } from "../writing/look.ts";
import { readLogo } from "./logo.ts";

export const Brand = Schema.Struct({
  name: Schema.String,
  address: Schema.String,
  logo: Schema.NullOr(Schema.Struct({ url: Schema.String, width: Schema.Int, height: Schema.Int })),
  look: Schema.Struct({
    background: Schema.String,
    foreground: Schema.String,
    muted: Schema.String,
    mutedForeground: Schema.String,
    primary: Schema.String,
    primaryForeground: Schema.String,
    border: Schema.String,
    radius: Schema.String,
    font: Schema.String,
    headingFont: Schema.String,
    link: Schema.String,
  }),
});
export type Brand = typeof Brand.Type;

export const currentBrand = Effect.gen(function* () {
  const { address } = yield* Site;
  const { definition } = (yield* Call).release;
  return {
    name: definition.name,
    address,
    logo: yield* readLogo,
    look: lookOf(definition),
  } satisfies Brand;
});
