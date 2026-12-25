import type { StaffRights } from "@repo/definition";
import * as Effect from "effect/Effect";

import { staffRefusal } from "../refusal.ts";
import { Call } from "./call.ts";
import type { StaffNeeds } from "./contract.ts";

/**
 * What the member of staff may do who caused this, in Studio or with a button of the site. `null` for
 * a visitor, a job and an event.
 */
export const rightsBehind = Effect.map(Call, ({ staff, pressedBy }) => staff ?? pressedBy);

/** Refuses what a member of staff may not do. */
export const checkRights = Effect.fnUntraced(function* (
  { areas, hasAuthenticator, passedSecondStep }: StaffRights,
  { area, secondStep }: StaffNeeds,
) {
  if (area !== "own" && !areas.includes(area))
    return yield* staffRefusal("not_allowed", {
      en: "Your role doesn't include this. An owner of the site can change it.",
      fr: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
    });
  if (secondStep && !passedSecondStep)
    return yield* staffRefusal(
      "second_step",
      hasAuthenticator
        ? {
            en: "Sign in again with a code from your authenticator app.",
            fr: "Reconnectez-vous avec un code de votre application d'authentification.",
          }
        : {
            en: "Connect an authenticator app in your settings first.",
            fr: "Reliez d'abord une application d'authentification dans vos réglages.",
          },
    );
});
