import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** Colleagues see it beside what somebody did, and it appears in invitations. */
export const cleanName = (text: string) => {
  const name = text.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  return name && name.length <= 100
    ? Effect.succeed(name)
    : staffRefusal(
        "invalid",
        name
          ? { en: "Use at most 100 characters.", fr: "Utilisez 100 caractères au plus." }
          : { en: "Write your name.", fr: "Écrivez votre nom." },
        { fields: ["name"] },
      );
};
