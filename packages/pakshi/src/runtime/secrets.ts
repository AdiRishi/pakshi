import { currentContext } from "./context.ts";

export function readSecret(name: string) {
  const value = currentContext().findSecret(name);
  if (value === undefined)
    throw new Error(`The secret ${name} has no value. Run pakshi secret set ${name}.`);
  return value;
}

/** `site.secrets`. The values are hidden, so that logging it doesn't show them. */
export const secretsOf = (names: readonly string[]) =>
  Object.defineProperties(
    {},
    Object.fromEntries(names.map((name) => [name, { get: () => readSecret(name) }])),
  );
