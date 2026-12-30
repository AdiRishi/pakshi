import { queryOptions } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Listed = Answer<"invoices.list">["items"][number];
export type Invoice = Answer<"invoices.get">;
export type Narrowed = Pick<
  Question<"invoices.list">,
  "search" | "kind" | "issuer" | "isReady" | "days"
>;

/** Why the buyer can't have a document yet, or that they can. */
export type Standing = "archiving" | "pending" | "unknown" | "rejected" | "ready";

export function standingOf({ isReady, fiscalStatus }: Pick<Listed, "isReady" | "fiscalStatus">) {
  if (isReady) return "ready";
  return fiscalStatus === null || fiscalStatus === "accepted" ? "archiving" : fiscalStatus;
}

export const standingOfInvoice = ({ isReady, fiscalisation }: Invoice): Standing =>
  standingOf({ isReady, fiscalStatus: fiscalisation?.status ?? null });

/** A copy is stored within seconds, and a tax office can take its time. */
const looksAgain = { archiving: 2_000, pending: 15_000, unknown: 15_000 } as const;

export const looksAgainAfter = (all: readonly Standing[]) =>
  Math.min(
    ...all.map((one) => (one === "ready" || one === "rejected" ? Infinity : looksAgain[one])),
  );

export const invoiceQuery = (id: string) => ask("invoices.get", { id });

/** The invoice that counts now in place of this one. A replacement can have been wrong too. */
export function replacementOf({ number, related }: Invoice) {
  let latest: Listed | undefined;
  for (const one of related)
    if (one.kind === "invoice" && one.corrects.includes(latest?.number ?? number)) latest = one;
  return latest;
}

export const invoicesQuery = (input: Question<"invoices.list">) =>
  queryOptions({
    queryKey: ["invoices.list", input],
    queryFn: ({ signal }) => api.call("invoices.list", input, { signal }),
  });

/** The browser gets a file from the website's own address, so this page stays. */
export async function downloadInvoices(chosen: Question<"invoices.download">["chosen"]) {
  const { url } = await api.call("invoices.download", { chosen });
  location.assign(url);
}
