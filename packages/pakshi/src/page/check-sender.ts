import type { InputsOfForm } from "@repo/definition";
import { formInputs } from "@repo/definition/wire";

import type { Context } from "../calling/context.ts";
import { holdsText } from "./holds-text.ts";
import { parts } from "./pack.ts";
import { whoIsHere } from "./who-is-here.ts";

function numberIn(form: FormData, name: string) {
  const written = Number(form.get(name) ?? Number.NaN);
  return Number.isFinite(written) ? written : null;
}

/**
 * Refuses an `<ActionForm>` that a program has filled in. Whoever is signed in has shown an address, and
 * is stopped by staff and not by a guess.
 */
export async function checkSender(
  context: Context,
  {
    action,
    form,
    inputs,
  }: { readonly action: string; readonly form: FormData; readonly inputs: InputsOfForm },
) {
  // `useAction` sends a file like this, and has no form on the page.
  if (form.has(parts.input) || !holdsText(form, inputs)) return;
  if (await whoIsHere(context)) return;
  await context.site.ask("forms.check_sender", {
    action,
    isTrapped: Boolean(form.get(formInputs.trap)),
    waited: numberIn(form, formInputs.waited),
    opened: numberIn(form, formInputs.opened),
  });
}
