import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { DeliveryCalls } from "../contract/staff/deliveries.ts";
import {
  countTagged,
  deleteDelivery,
  deliveryThing,
  saveDelivery,
  showDeliveries,
} from "../staff/deliveries.ts";
import { deleteZone, saveZone, showZones, zoneThing } from "../staff/zones.ts";
import type { Services } from "./services.ts";

/** How orders reach their buyers. */
export const deliveries = {
  things: { delivery: deliveryThing, zone: zoneThing },
  layer: DeliveryCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.deliveries": handle(showDeliveries),
      "shop.save_delivery": handle(saveDelivery),
      "shop.delete_delivery": handle(deleteDelivery),
      "shop.count_tagged": handle(countTagged),
      "shop.zones": handle(showZones),
      "shop.save_zone": handle(saveZone),
      "shop.delete_zone": handle(deleteZone),
    })),
  ),
};
