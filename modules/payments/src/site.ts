import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** Where the site is, such as "https://millstreet.example". Its payment pages are there too. */
export const siteAddress = Effect.map(Site, ({ address }) => new URL(address));

export const siteTimeZone = Effect.map(Call, ({ release }) => release.definition.timeZone);
