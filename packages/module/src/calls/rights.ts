import { asksForCode, type Needs, type StaffRights } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { staffRefusal } from "../refusal.ts";
import { Call } from "./call.ts";
import { neededFor, permissionsOf, type StaffNeeds } from "./contract.ts";

/**
 * What the member of staff may do who caused this, in Studio or with a button of the site. `null` for
 * a visitor, a job and an event.
 */
export const rightsBehind = Effect.map(Call, ({ staff, pressedBy }) => staff ?? pressedBy);

/** Refuses what a member of staff may not do. */
export const checkRights = Effect.fnUntraced(function* (rights: StaffRights, needs: Needs) {
  const needed = permissionsOf(needs);
  if (!needed.every((one) => rights.permissions.includes(one)))
    return yield* staffRefusal("not_allowed", {
      en: "Your role doesn't include this. An owner of the site can change it.",
      fr: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
    });
  if (needed.some(asksForCode)) yield* checkSecondStep(rights);
});

/** The same for what an operation needs. */
export const checkNeeds = Effect.fnUntraced(function* (
  rights: StaffRights,
  needs: StaffNeeds,
  input: Json,
) {
  yield* checkRights(rights, neededFor(needs, input));
  if (needs.secondStep) yield* checkSecondStep(rights);
});

/** Refuses until they send a code. `fields` has "code" if a code from their app is all it takes. */
export const checkSecondStep = Effect.fnUntraced(function* ({
  hasAuthenticator,
  passedSecondStep,
}: StaffRights) {
  if (passedSecondStep) return;
  return yield* hasAuthenticator
    ? staffRefusal(
        "second_step",
        {
          en: "Enter the code that your authenticator app shows now.",
          fr: "Entrez le code que votre application d'authentification affiche.",
        },
        { fields: ["code"] },
      )
    : staffRefusal("second_step", {
        en: "Connect an authenticator app in your settings first.",
        fr: "Reliez d'abord une application d'authentification dans vos réglages.",
      });
});

/** Whether amounts are for them. A site that takes no payments has only prices that everybody reads. */
export const seesAmounts = ({ staff, release }: Pick<Call["Service"], "staff" | "release">) =>
  !staff || !release.definition.payments || staff.permissions.includes("payments.read");

/** For a field that says in `changeNeeds` what somebody needs to change it. */
export const fieldIsLocked = (name: string, label: string) =>
  staffRefusal(
    "not_allowed",
    {
      en: `Your role can't change "${label}". An owner of the site can.`,
      fr: `Votre rôle ne permet pas de changer « ${label} ». Un propriétaire du site le peut.`,
    },
    { fields: [name] },
  );
