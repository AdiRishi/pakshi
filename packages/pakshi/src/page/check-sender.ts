import type { Fields } from "@repo/definition";
import { formInputs } from "@repo/definition/wire";

import type { Context } from "../calling/context.ts";
import { parts } from "./pack.ts";
import { whoIsHere } from "./who-is-here.ts";

const holdsText = new Set(["text", "group", "address"]);

/** Whether somebody wrote something into it. What only chooses or presses can't carry an advert. */
const hasText = (form: FormData, fields: Fields) =>
  [...form].some(([input, value]) => {
    const [name = ""] = input.split(".", 1);
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    return field !== undefined && holdsText.has(field.kind) && value !== "";
  });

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
  { action, form, fields }: { readonly action: string; form: FormData; readonly fields: Fields },
) {
  // `useAction` sends a file like this, and has no form on the page.
  if (form.has(parts.input) || !hasText(form, fields)) return;
  if (await whoIsHere(context)) return;
  await context.site.ask("forms.check_sender", {
    action,
    isTrapped: Boolean(form.get(formInputs.trap)),
    waited: numberIn(form, formInputs.waited),
    opened: numberIn(form, formInputs.opened),
  });
}
