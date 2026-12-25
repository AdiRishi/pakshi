import { formInputs } from "@repo/definition/wire";

import { openedAt } from "#form-page";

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
