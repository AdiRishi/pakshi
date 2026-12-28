import { defineModule } from "@repo/module/runtime";

import { availabilityOf } from "../catalogue/availability.ts";
import { catalogue as contract } from "../contract/catalogue.ts";

/** What buyers can get. */
export const catalogue = defineModule(contract, {
  migrations: [],
  handlers: { availability: availabilityOf },
});
