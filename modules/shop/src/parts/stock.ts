import type { Collections } from "@repo/data";
import { defineModule, type Module } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import { stock as contract } from "../contract/stock.ts";
import { components, setComponents } from "../stock/components.ts";
import { countStock, receiveStock, takeOutStock } from "../stock/correct.ts";
import {
  arrivals,
  expectStock,
  reschedule,
  expectedThing,
  expectedStock,
} from "../stock/expected.ts";
import {
  adjustLevel,
  commitments,
  countLevel,
  createItem,
  inventoryItem,
} from "../stock/levels.ts";
import { readLocations, saveLocation } from "../stock/locations.ts";
import { listItems, listStock, stockHistory, stockOf } from "../stock/read.ts";
import { reserve, release, reservations } from "../stock/reservations.ts";
import { stockThing, warningThing } from "../stock/thing.ts";
import { transfer, receiveTransfer, transfers } from "../stock/transfers.ts";
import { setWarnings } from "../stock/warnings.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: {
    reserve,
    release,
    reservations,
    transfer,
    receive_transfer: receiveTransfer,
    transfers,
    item: inventoryItem,
    items: listItems,
    commitments,
    adjust: adjustLevel,
    create_item: createItem,
    count_level: countLevel,
    components,
    set_components: setComponents,
    locations: () => readLocations,
    save_location: saveLocation,
    expected: expectedStock,
    expect: expectStock,
    arrive: arrivals,
    reschedule,
    of: stockOf,
    list: listStock,
    count: countStock,
    set_warnings: setWarnings,
    receive: receiveStock,
    take_out: takeOutStock,
    history: stockHistory,
  },
});

/** How many there are of each variant. */
export const stock: Pick<Module<PaymentsServices | Collections>, "operations" | "things"> = {
  operations,
  things: { expected: expectedThing, stock: stockThing, warnings: warningThing },
};
