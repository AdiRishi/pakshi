import type { SiteCourier } from "./courier.ts";

export interface SiteInvoiceProvider extends Pick<SiteCourier, "title" | "secrets"> {
  readonly id: string;
}

/** The handler name is also the authority saved with each registration. */
export const invoiceAuthority = ({ id }: SiteInvoiceProvider) => `invoice.${id}`;
