import { customers } from "@pakshi/customers";
import { defineSite } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { customers: customers() } });

export function open(binding: RuntimeBinding) {
  const site = createClient(config, { PAKSHI: binding });
  // @ts-expect-error Customer IDs are for modules. A site uses the visitor's account.
  return site.customers.lookup("listener");
}
