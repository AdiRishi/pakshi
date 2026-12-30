import { wireMoney } from "@repo/definition/wire";

import type { Scope } from "../scope.ts";
import type { Calls, Method } from "./commerce-calls.ts";

export interface Invoices {
  /** Active issuers, their next numbers and any series awaiting confirmation after restore. */
  issuers(): Promise<Calls["invoices.issuers"]["output"]>;
  issuerHistory(id: string): Promise<Calls["invoices.issuer_history"]["output"]>;
  country(country: string): Promise<Calls["invoices.country"]["output"]>;
  readonly preview: Method<"invoices.preview">;
  /** Use a null ID to add an issuer. Pass the revision and next numbers in expected to guard an edit. */
  readonly saveIssuer: Method<"invoices.save_issuer">;
  removeIssuer(id: string): Promise<void>;
  confirmNumbers(issuers: Calls["invoices.confirm_numbers"]["input"]["issuers"]): Promise<void>;
  readonly list: Method<"invoices.list">;
  /** The stored facts, in the currency's smallest unit. Only share the buyer link when isReady. */
  get(id: string): Promise<Calls["invoices.get"]["output"]>;
  readonly about: Method<"invoices.about">;
  download(
    chosen: Calls["invoices.download"]["input"]["chosen"],
  ): Promise<Calls["invoices.download"]["output"]>;
}

const wireIssuer = ({ collects, ...issuer }: Calls["invoices.save_issuer"]["input"]["issuer"]) => ({
  ...issuer,
  collects: collects.map(({ goodsUpTo, ...place }) => ({
    ...place,
    goodsUpTo: goodsUpTo && wireMoney(goodsUpTo.minorUnits, goodsUpTo.currency),
  })),
});

export const invoiceClient = ({ ask }: Scope): Invoices => ({
  issuers: () => ask("invoices.issuers", {}),
  issuerHistory: (id) => ask("invoices.issuer_history", { id }),
  country: (country) => ask("invoices.country", { country }),
  preview: ({ issuer, ...draft }) =>
    ask("invoices.preview", { ...draft, issuer: wireIssuer(issuer) }),
  saveIssuer: ({ issuer, ...change }) =>
    ask("invoices.save_issuer", { ...change, issuer: wireIssuer(issuer) }),
  removeIssuer: (id) => ask("invoices.remove_issuer", { id }),
  confirmNumbers: (issuers) => ask("invoices.confirm_numbers", { issuers }),
  list: (filters) => ask("invoices.list", filters),
  get: (id) => ask("invoices.get", { id }),
  about: (purchase) => ask("invoices.about", purchase),
  download: (chosen) => ask("invoices.download", { chosen }),
});
