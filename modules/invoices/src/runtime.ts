export { invoicesModule } from "./module.ts";
export { cloudflarePrinter } from "./printing/cloudflare.ts";
export { pretendPrinter } from "./printing/pretend.ts";
export { Printer, PrintFailed } from "./printing/printer.ts";

/** Issued amounts in the currency of the sale. Credit notes have positive face values. */
export const issuedAmounts = `SELECT source, source_id, number, currency, issued_at, kind, gross, net
  FROM invoices_documents`;
