import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

/** Colleagues see it beside what somebody did, and it appears in invitations. */
export const cleanName = (text: string) => {
  const name = text.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  return name && name.length <= 100
    ? Effect.succeed(name)
    : new Refusal({
        code: "invalid",
        message: name ? "Use at most 100 characters." : "Write your name.",
        fields: ["name"],
      });
};
