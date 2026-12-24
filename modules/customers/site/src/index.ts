import { defineSiteModule } from "pakshi";

/**
 * Keeps one customer record for each visitor who signs in and buys, for modules such as Access
 * and Subscriptions.
 */
export function customers() {
  return defineSiteModule({
    id: "customers",
    runtime: "@pakshi/customers-runtime",
    options: {},
    client: () => ({}),
  });
}
