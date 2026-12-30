import { AsyncLocalStorage } from "node:async_hooks";

import { type PretendCompany, providerCases } from "@repo/payments/provider-cases";
import { siteProvider } from "@repo/payments/site-provider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { decode, type PaymentProvider, partsOfProvider } from "pakshi/extension";
import { afterEach, beforeEach, describe } from "vitest";

export type { PretendCompany };

// A provider can await a signature before it calls fetch, while other tests use different companies.
const connections = new AsyncLocalStorage<typeof fetch>();
const originals = new WeakMap<typeof fetch, typeof fetch>();
let activeTests = 0;

function routeRequests() {
  const original = globalThis.fetch;
  if (originals.has(original)) return;
  const route: typeof fetch = (input, init) => (connections.getStore() ?? original)(input, init);
  originals.set(route, original);
  globalThis.fetch = route;
}

function restoreFetch() {
  const original = originals.get(globalThis.fetch);
  if (original) globalThis.fetch = original;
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
  const withKeys = (valueOf: (name: string) => string) => {
    let listsRefunds = true;
    const provider = siteProvider({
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
              const answered = await connections.run(
                fetch,
                call,
                decode({ question, secrets: keys }),
              );
              // The Runtime turns both an absent takenBack and an empty list into [].
              if (question.ask === "takenBack") listsRefunds = answered !== undefined;
              // On the way from the site to the Runtime, only JSON is left of it.
              return JSON.parse(JSON.stringify(answered ?? null));
            },
            catch: (error) => ({ message: String(error) }),
          }),
        ),
    });
    return { provider, listsRefunds: () => listsRefunds };
  };

  describe(`The payment provider ${about.title}`, () => {
    beforeEach(({ onTestFinished }) => {
      activeTests++;
      routeRequests();
      // A parent afterEach can remove our route while another provider is still waiting.
      onTestFinished(() => {
        if (--activeTests > 0) routeRequests();
        else restoreFetch();
      });
    });
    afterEach(() => {
      if (activeTests === 1) restoreFetch();
    });
    providerCases(
      () => ({
        ...withKeys((name) => {
          const value = secrets[name];
          if (value === undefined) throw new Error(`secrets has no value for ${name}.`);
          return value;
        }),
        withWrongKey: withKeys((name) => `wrong-${name}`).provider,
        company: company(),
      }),
      { currency: amounts[0].currency, amounts },
    );
  });
}
