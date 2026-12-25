import { ask, type Answer } from "../../api.ts";

export const deliveriesQuery = ask("shop.deliveries", {});
export type Delivery = Answer<"shop.deliveries">[number];
