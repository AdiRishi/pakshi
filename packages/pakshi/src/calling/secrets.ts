import { authorError } from "@repo/module/site";

import { currentContext } from "./context.ts";

export function readSecret(name: string) {
  const value = currentContext().findSecret(name);
  if (!value)
    throw authorError(
      `The secret ${name} has no value. Write ${name}=... into .dev.vars for development, or run \`npx pakshi secret set ${name}\` for the live site.`,
    );
  return value;
}

/** `site.secrets`. The values are hidden, so that logging it doesn't show them. */
export const secretsOf = (names: readonly string[]) =>
  Object.defineProperties(
    {},
    Object.fromEntries(names.map((name) => [name, { get: () => readSecret(name) }])),
  );
