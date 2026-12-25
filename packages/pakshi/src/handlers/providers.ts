import type { Json } from "@repo/definition";

import type { ValueObject } from "../data/value.ts";
import { readSecret } from "../runtime/secrets.ts";
import type { HandlerRegistry } from "./registry.ts";

/** One thing that a provider by another author does for Pakshi, such as sending an email. */
interface ProviderFunction {
  /** Such as "email.send". */
  readonly name: string;
  /** The names of the secrets that it needs. */
  readonly secrets: readonly string[];
  readonly run: (input: never, secrets: never) => Promise<{ readonly [name: string]: Json } | void>;
}

/** Lets the Runtime call a provider's function in the site, where its code and its secrets are. */
export function addProvider(registry: HandlerRegistry, { name, secrets, run }: ProviderFunction) {
  // SAFETY: The Runtime sends what `@pakshi/module` declares for this function, and it is JSON.
  const call = run as (input: ValueObject, secrets: ProviderSecrets) => ReturnType<typeof run>;
  registry.add("provider", name, null, async (input) => {
    const values = Object.fromEntries(secrets.map((secret) => [secret, readSecret(secret)]));
    return (await call(input, values)) ?? null;
  });
}

interface ProviderSecrets {
  readonly [name: string]: string;
}
