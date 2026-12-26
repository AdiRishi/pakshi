import { queryOptions } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Listed = Answer<"invoices.list">["items"][number];
export type Invoice = Answer<"invoices.get">;
export type Narrowed = Pick<Question<"invoices.list">, "search" | "kind" | "issuer" | "days">;

export const invoiceQuery = (id: string) => ask("invoices.get", { id });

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
