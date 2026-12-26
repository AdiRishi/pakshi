import type { Needs, StaffRights } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { staffRefusal } from "../refusal.ts";
import { Call } from "./call.ts";
import { asksForCode } from "./codes.ts";
import { neededFor, permissionsOf, type StaffNeeds } from "./contract.ts";

/**
 * What the member of staff may do who caused this, in Studio or with a button of the site. `null` for
 * a visitor, a job and an event.
 */
export const rightsBehind = Effect.map(Call, ({ staff, pressedBy }) => staff ?? pressedBy);

/** Whether they have all of this. `null` is a visitor or a job, which has nothing. */
export const mayDo = (rights: Pick<StaffRights, "permissions"> | null, needs: Needs) =>
  rights !== null && permissionsOf(needs).every((one) => rights.permissions.includes(one));

/** Refuses what a member of staff may not do. */
export const checkRights = Effect.fnUntraced(function* (rights: StaffRights, needs: Needs) {
  if (!mayDo(rights, needs))
    return yield* staffRefusal("not_allowed", {
      en: "Your role doesn't include this. An owner of the site can change it.",
      fr: "Votre rôle ne le permet pas. Un propriétaire du site peut le changer.",
    });
  if (permissionsOf(needs).some(asksForCode)) yield* checkSecondStep(rights);
});

interface Asked {
  /** The name of the operation. */
  readonly operation: string;
  readonly needs: StaffNeeds;
  readonly input: Json;
}
/** The same for what an operation needs. */
export const checkNeeds = Effect.fnUntraced(function* (
  rights: StaffRights,
  { operation, needs, input }: Asked,
) {
  yield* checkRights(rights, neededFor(needs, input));
  if (asksForCode(operation)) yield* checkSecondStep(rights);
});

/** Whether an operation asks for a code, by its name or by the permission that it needs. */
export const needsCode = ({ operation, needs, input }: Asked) =>
  asksForCode(operation) || permissionsOf(neededFor(needs, input)).some(asksForCode);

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
        en: "Connect an authenticator app in your account first.",
        fr: "Reliez d'abord une application d'authentification dans votre compte.",
      });
});

/** Whether amounts are for them. A site that takes no payments has only prices that everybody reads. */
export const seesAmounts = ({ staff, release }: Pick<Call["Service"], "staff" | "release">) =>
  !staff || !release.definition.payments || mayDo(staff, "payments.read");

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
