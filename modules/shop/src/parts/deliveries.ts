import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { DeliveryCalls } from "../contract/staff/deliveries.ts";
import {
  deleteDelivery,
  deliveryThing,
  saveDelivery,
  showDeliveries,
} from "../staff/deliveries.ts";
import type { Services } from "./services.ts";

/** How orders reach their buyers. */
export const deliveries = {
  things: { delivery: deliveryThing },
  layer: DeliveryCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.deliveries": handle(showDeliveries),
      "shop.save_delivery": handle(saveDelivery),
      "shop.delete_delivery": handle(deleteDelivery),
    })),
  ),
};
