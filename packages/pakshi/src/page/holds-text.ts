import type { InputsOfForm } from "@repo/definition";

/** Whether somebody wrote something into a form. What only chooses or presses can't carry an advert. */
export const holdsText = (form: FormData, inputs: InputsOfForm) =>
  [...form].some(
    ([name, value]) => Object.hasOwn(inputs, name) && inputs[name]?.isFree === true && value !== "",
  );
