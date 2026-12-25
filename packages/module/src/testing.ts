import { providerCases } from "@repo/payments/provider-cases";
import { siteProvider } from "@repo/payments/site-provider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { decode, type PaymentProvider, partsOfProvider } from "pakshi/extension";
import { afterEach, describe, vi } from "vitest";

/** Your company for a test. It answers as its documentation says, and remembers what it did. */
export interface PretendCompany {
  /** Gets every request that your provider makes with `fetch`. */
  readonly answer: (request: Request) => Promise<Response>;
  /** A buyer pays on your company's page. `false` if nobody can any more. */
  readonly pay: (checkout: string) => boolean;
  /** How many payments there are for the `id` of a checkout or a charge, paid or not. */
  readonly payments: (id: string) => number;
  /** The amount in the request for a checkout, as it was written there. */
  readonly amountOf: (checkout: string) => string;
  /** The message that it sends when somebody has paid. For a provider with `notices`. */
  readonly notice?: (checkout: string) => Promise<{ headers: Headers; body: string }>;
  /** All that it has given back. For a provider with `refunds`. */
  readonly refunds?: readonly unknown[];
}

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
  readonly minor: number;
  readonly asked: string;
}

/**
 * Tests a payment provider with Vitest against a company that you pretend: the same cases that
 * Pakshi's own providers pass, as far as they fit. They cover a payment that is opened twice, an
 * answer that never arrives, a buyer who pays while the page closes, a forged notice, a wrong key and a
 * wrong amount.
 */
export function testPaymentProvider(
  provider: PaymentProvider,
  { company, secrets, amounts }: ProviderTest,
) {
  const { about, answer } = partsOfProvider(provider);
  // SAFETY: A site reads what the Runtime sends the same way.
  const call = answer as (input: ReturnType<typeof decode>) => ReturnType<typeof answer>;
  const withKeys = (valueOf: (name: string) => string) =>
    siteProvider({
      about,
      secrets: Object.fromEntries(
        Object.keys(about.secrets).map((name) => [name, Redacted.make(valueOf(name))]),
      ),
      run: ({ question, secrets: keys }) =>
        Effect.flatMap(FetchHttpClient.Fetch, (fetch) =>
          Effect.tryPromise({
            try: async () => {
              vi.stubGlobal("fetch", fetch);
              const answered = await call(decode({ question, secrets: keys }));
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
