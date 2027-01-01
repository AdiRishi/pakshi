import type { SiteDefinition as Definition } from "@repo/definition";
import type { ProviderAnswer, SitePaymentProvider } from "@repo/definition/wire";
import type { Currency } from "@repo/module/site";

import type { PaymentProvider, SiteDefinition } from "./site-definition.ts";

/** What `definePaymentProvider` was given, for the site that uses the provider. */
export interface PaymentProviderParts {
  readonly id: string;
  /** What the Runtime has to know. */
  readonly about: SitePaymentProvider;
  /** Runs the function that a question of the Runtime names, with the owner's keys. */
  readonly answer: (input: never) => Promise<ProviderAnswer>;
}

/** Turns the parts into what a site can put in `payments.currencies`. */
export const paymentProviderFrom = <C extends Currency>(
  parts: PaymentProviderParts,
): PaymentProvider<C> => parts;

export const partsOfProvider = (provider: PaymentProvider) =>
  // SAFETY: Only `paymentProviderFrom` makes one.
  provider as PaymentProvider & PaymentProviderParts;

type WrittenPayments = NonNullable<SiteDefinition["payments"]>;

/** Those that the site brings itself, each of them once. */
export const ownProviders = ({ currencies }: WrittenPayments) =>
  [...new Set(Object.values(currencies).filter((by) => by instanceof Object))].map(partsOfProvider);

/** The same with the names of its providers, and with what the Runtime has to know about them. */
export function paymentsDefinition(payments: WrittenPayments): NonNullable<Definition["payments"]> {
  const { invoiceProvider, ...rest } = payments;
  const own = ownProviders(payments);
  return {
    ...rest,
    ...(invoiceProvider && { invoiceProvider: invoiceProvider.about }),
    currencies: Object.fromEntries(
      Object.entries(payments.currencies).map(([currency, by]) => [
        currency,
        by instanceof Object ? by.id : by,
      ]),
    ),
    ...(own.length > 0 && {
      providers: Object.fromEntries(own.map(({ id, about }) => [id, about])),
    }),
  };
}
