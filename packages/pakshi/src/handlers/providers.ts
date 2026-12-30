import type { Json } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";

import { readSecret } from "../calling/secrets.ts";
import type { CourierParts } from "../definition/courier.ts";
import type { PaymentProviderParts } from "../definition/payment-provider.ts";
import type { InvoiceProvider } from "../definition/site-definition.ts";
import type { TaxProvider } from "../definition/tax-provider.ts";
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

/** Lets the Runtime ask a provider by another author. It sends the owner's keys along. */
export function addCompany(
  registry: HandlerRegistry,
  /** Such as "payments.kitepay". */
  name: string,
  answer:
    | PaymentProviderParts["answer"]
    | CourierParts["answer"]
    | TaxProvider["answer"]
    | InvoiceProvider["answer"],
) {
  // SAFETY: The Runtime sends a question and the keys, which is what `@pakshi/module` takes.
  const call = answer as (input: ValueObject) => ReturnType<typeof answer>;
  // SAFETY: It goes to the Runtime as JSON, which writes a date as text, and the Runtime checks it.
  registry.add("provider", name, null, async (input) => ((await call(input)) ?? null) as Json);
}

interface ProviderSecrets {
  readonly [name: string]: string;
}
