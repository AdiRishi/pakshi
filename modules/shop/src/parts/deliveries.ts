import {
  type Settings,
  type Site,
  type Module,
  type Modules,
  type Database,
  defineModule,
} from "@repo/module/runtime";

import { deliverySettings } from "../contract/staff/deliveries.ts";
import type { Couriers } from "../couriers/service.ts";
import { listZones } from "../delivery/rows.ts";
import {
  countTagged,
  deleteDelivery,
  deliveryThing,
  saveDelivery,
  showDeliveries,
} from "../staff/deliveries.ts";
import { tryDelivery } from "../staff/try-delivery.ts";
import { deleteZone, saveZone, zoneThing } from "../staff/zones.ts";

const { operations } = defineModule(deliverySettings, {
  migrations: [],
  handlers: {
    deliveries: showDeliveries,
    save_delivery: saveDelivery,
    delete_delivery: deleteDelivery,
    try_delivery: tryDelivery,
    count_tagged: countTagged,
    zones: () => listZones,
    save_zone: saveZone,
    delete_zone: deleteZone,
  },
});

export const deliveries: Pick<
  Module<Database | Modules | Couriers | Settings | Site>,
  "things" | "operations"
> = {
  operations,
  things: { delivery: deliveryThing, zone: zoneThing },
};
