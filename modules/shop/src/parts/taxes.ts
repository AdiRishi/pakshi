import { type Database, defineModule, type Module, type Modules } from "@repo/module/runtime";

import { taxes as contract } from "../contract/taxes.ts";
import {
  aboutCountry,
  deleteRate,
  listKinds,
  orderTax,
  rateThing,
  saveRate,
  showPlaces,
} from "../staff/taxes.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: {
    of_order: orderTax,
    places: () => showPlaces,
    country: aboutCountry,
    kinds: () => listKinds,
    save_rate: saveRate,
    delete_rate: deleteRate,
  },
});

/** How much tax is in what the shop sells. */
export const taxes: Pick<Module<Database | Modules>, "operations" | "things"> = {
  operations,
  things: { tax_rate: rateThing },
};
