import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/** Colleagues see it beside what somebody did, and it appears in invitations. */
export const cleanName = (text: string) => {
  const name = text.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  return name && name.length <= 100
    ? Effect.succeed(name)
    : staffRefusal("invalid", name ? forStaff.said("name.long") : forStaff.said("name.empty"), {
        fields: ["name"],
      });
};
