import { type Module, type Database, defineModule } from "@repo/module/runtime";

import { deliverySettings } from "../contract/staff/deliveries.ts";
import { listZones } from "../delivery/rows.ts";
import {
  countTagged,
  deleteDelivery,
  deliveryThing,
  saveDelivery,
  showDeliveries,
} from "../staff/deliveries.ts";
import { deleteZone, saveZone, zoneThing } from "../staff/zones.ts";

const { operations } = defineModule(deliverySettings, {
  migrations: [],
  handlers: {
    deliveries: showDeliveries,
    save_delivery: saveDelivery,
    delete_delivery: deleteDelivery,
    count_tagged: countTagged,
    zones: () => listZones,
    save_zone: saveZone,
    delete_zone: deleteZone,
  },
});

export const deliveries: Pick<Module<Database>, "things" | "operations"> = {
  operations,
  things: { delivery: deliveryThing, zone: zoneThing },
};
