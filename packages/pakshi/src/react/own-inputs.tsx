import { formInputs, leastTimeOpen } from "@repo/definition/wire";

import { openedAt } from "#form-page";

/**
 * Says how long the page was open. A browser that fills in an address can be faster than any person and
 * isn't a program, so this waits until nobody is taken for one. A timer can come a moment too early.
 */
export async function sayTimeOpen(form: FormData) {
  const left = leastTimeOpen + 50 - performance.now();
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  form.set(formInputs.waited, String(Math.round(performance.now())));
}

/** With these, the Runtime can tell a person from a program, without a service from outside. */
export function OwnInputs() {
  return (
    <div hidden>
      <label>
        Website <input name={formInputs.trap} autoComplete="off" tabIndex={-1} />
      </label>
      <input
        type="hidden"
        name={formInputs.opened}
        defaultValue={openedAt()}
        suppressHydrationWarning
      />
    </div>
  );
}
