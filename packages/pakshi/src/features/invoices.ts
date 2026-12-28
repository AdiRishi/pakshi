import type { Input } from "@repo/module/contract";

import type { SiteCall } from "../calling/calls.ts";
import type { Scope } from "../scope.ts";

type Request<Name extends Extract<SiteCall["_tag"], `invoices.${string}`>> = Input<SiteCall, Name>;

export const invoiceClient = ({ ask }: Scope) => ({
  /** Active issuers, their next numbers and any series awaiting confirmation after restore. */
  issuers: () => ask("invoices.issuers", {}),
  issuerHistory: (id: string) => ask("invoices.issuer_history", { id }),
  country: (country: string) => ask("invoices.country", { country }),
  preview: (draft: Request<"invoices.preview">) => ask("invoices.preview", draft),
  /** Use a null ID to add an issuer. Pass the revision and next numbers in expected to guard an edit. */
  saveIssuer: (change: Request<"invoices.save_issuer">) => ask("invoices.save_issuer", change),
  removeIssuer: (id: string) => ask("invoices.remove_issuer", { id }),
  confirmNumbers: (issuers: Request<"invoices.confirm_numbers">["issuers"]) =>
    ask("invoices.confirm_numbers", { issuers }),
  list: (filters: Request<"invoices.list">) => ask("invoices.list", filters),
  /** The stored facts, in the currency's smallest unit. Only share the buyer link when isReady. */
  get: (id: string) => ask("invoices.get", { id }),
  about: (purchase: Request<"invoices.about">) => ask("invoices.about", purchase),
  download: (chosen: Request<"invoices.download">["chosen"]) =>
    ask("invoices.download", { chosen }),
});

export type Invoices = ReturnType<typeof invoiceClient>;
