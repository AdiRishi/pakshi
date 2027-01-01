import { checkProvider } from "@repo/definition/check";
import type {
  Refused,
  SiteTaxProvider,
  TaxQuote,
  TaxRequest,
  TaxAction,
  TaxSale,
  TaxReversal,
  TaxReceipt,
  TaxLookup,
} from "@repo/definition/wire";

type Keys<Secret extends string> = Readonly<Record<Secret, string>>;

export interface NewTaxProvider<Secret extends string> {
  /** Permanent, in small letters and digits. */
  readonly id: string;
  readonly title: string;
  /** Key names begin with the ID in capitals. Each value explains where the owner finds the key. */
  readonly secrets: Keys<Secret>;
  readonly check?: (secrets: Keys<NoInfer<Secret>>) => Promise<"ready" | "test" | "refused">;
  /** Quote the included tax without recording a sale. */
  readonly calculate: (
    request: TaxRequest,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<TaxQuote | Refused>;
  /** Omit for quote-only services. Writes must be idempotent by operation. */
  readonly recording?: {
    readonly record: (sale: TaxSale, secrets: Keys<NoInfer<Secret>>) => Promise<TaxReceipt>;
    readonly reverse: (credit: TaxReversal, secrets: Keys<NoInfer<Secret>>) => Promise<TaxReceipt>;
    /** Report absence only when it is safe to repeat the same write. */
    readonly lookup: (
      key: Pick<TaxSale, "operation">,
      secrets: Keys<NoInfer<Secret>>,
    ) => Promise<TaxLookup>;
  };
}

/** A tax calculator installed in a shop. */
export interface TaxProvider {
  readonly id: string;
  readonly about: SiteTaxProvider;
  readonly answer: (
    input: never,
  ) => Promise<TaxQuote | TaxLookup | Refused | "ready" | "test" | "refused">;
}

/** Runs a tax calculator in the site Worker with the owner's keys. */
export function defineTaxProvider<
  const Id extends string,
  const Secret extends `${Uppercase<Id>}_${string}`,
>(provider: NewTaxProvider<Secret> & { readonly id: Id }): TaxProvider;
export function defineTaxProvider(provider: NewTaxProvider<string>): TaxProvider {
  const { id, title, secrets, recording } = provider;
  const problems = checkProvider(id, Object.keys(secrets), "tax provider");
  if (problems.length) throw new Error(problems.join("\n"));
  return {
    id,
    about: { title, secrets, ...(recording && { recording: true }) },
    async answer({
      request,
      secrets: keys,
    }: {
      request: TaxRequest | TaxAction | null;
      secrets: Keys<string>;
    }) {
      try {
        const state = (await provider.check?.(keys)) ?? "ready";
        if (request === null) return state;
        if (state === "refused") return { refused: "Connection refused." };
        if (!("action" in request)) return await provider.calculate(request, keys);
        if (!recording) return { refused: "This provider only calculates tax." };
        switch (request.action) {
          case "record":
            return await recording.record(request.input, keys);
          case "reverse":
            return await recording.reverse(request.input, keys);
          case "lookup":
            return await recording.lookup(request.input, keys);
        }
      } catch {
        // An SDK error can include credentials. Keep it out of the site Worker's error log.
        return { refused: "The tax provider didn't answer." };
      }
    },
  };
}
