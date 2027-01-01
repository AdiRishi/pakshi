import type { InputsOfForm } from "@repo/definition";
import { challengeToken, formInputs } from "@repo/definition/wire";

import { originOf, type Context } from "../calling/context.ts";
import { holdsText } from "./holds-text.ts";
import { parts } from "./pack.ts";
import { whoIsHere } from "./who-is-here.ts";

function numberIn(form: FormData, name: string) {
  const written = Number(form.get(name) ?? Number.NaN);
  return Number.isFinite(written) ? written : null;
}

/** The guest heuristic only covers free text. A protected operation always needs proof. */
export async function checkSender(
  context: Context,
  {
    action,
    form,
    inputs,
  }: {
    readonly action: string;
    readonly form: FormData;
    readonly inputs: InputsOfForm | "turnstile";
  },
) {
  // `useAction` sends a file like this, and has no form on the page.
  if (
    inputs !== "turnstile" &&
    (form.has(parts.input) || !holdsText(form, inputs) || (await whoIsHere(context)))
  )
    return;
  await context.site.ask("forms.check_sender", {
    action,
    ...(inputs === "turnstile" && {
      turnstile: { origin: originOf(context), token: challengeToken(form) },
    }),
    isTrapped: Boolean(form.get(formInputs.trap)),
    waited: numberIn(form, formInputs.waited),
    opened: numberIn(form, formInputs.opened),
  });
}
