import { type PretendCompany, providerCases } from "@repo/payments/provider-cases";
import { siteProvider } from "@repo/payments/site-provider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { decode, type PaymentProvider, partsOfProvider } from "pakshi/extension";
import { afterEach, describe, vi } from "vitest";

export type { PretendCompany };

export interface ProviderTest {
  /** A new one for each test. */
  readonly company: () => PretendCompany;
  /** The keys that it accepts. A test also tries others. */
  readonly secrets: { readonly [name: string]: string };
  /** What somebody owes in smallest units, and what your company wants to read for it: 1999 can be "19.99". */
  readonly amounts: readonly [Example, ...Example[]];
}
interface Example {
  readonly currency: string;
  readonly minorUnits: number;
  readonly asked: string;
}

/**
 * Tests a payment provider with Vitest against a company that you pretend: the same cases that
 * Pakshi's own providers pass, as far as they fit. They cover a payment that is opened twice, an
 * answer that never arrives, a company that answers with an error, a buyer who pays while the page
 * closes, money that is on its way, a refund that is listed, a forged notice and a wrong key.
 */
export function testPaymentProvider(
  provider: PaymentProvider,
  { company, secrets, amounts }: ProviderTest,
) {
  const { id, about, answer } = partsOfProvider(provider);
  // SAFETY: A site reads what the Runtime sends the same way.
  const call = answer as (input: ReturnType<typeof decode>) => ReturnType<typeof answer>;
  const withKeys = (valueOf: (name: string) => string) =>
    siteProvider({
      about,
      account: "the owner's",
      noticesUrl: `https://walks.example/pakshi/webhooks/${id}`,
      secrets: Object.fromEntries(
        Object.keys(about.secrets).map((name) => [name, Redacted.make(valueOf(name))]),
      ),
      run: ({ question, secrets: keys }) =>
        Effect.flatMap(FetchHttpClient.Fetch, (fetch) =>
          Effect.tryPromise({
            try: async () => {
              vi.stubGlobal("fetch", fetch);
              const answered = await call(decode({ question, secrets: keys }));
              // On the way from the site to the Runtime, only JSON is left of it.
              return JSON.parse(JSON.stringify(answered ?? null));
            },
            catch: (error) => ({ message: String(error) }),
          }),
        ),
    });

  describe(`The payment provider ${about.title}`, () => {
    afterEach(() => void vi.unstubAllGlobals());
    providerCases(
      () => ({
        provider: withKeys((name) => {
          const value = secrets[name];
          if (value === undefined) throw new Error(`secrets has no value for ${name}.`);
          return value;
        }),
        withWrongKey: withKeys((name) => `wrong-${name}`),
        company: company(),
      }),
      { currency: amounts[0].currency, amounts },
    );
  });
}
