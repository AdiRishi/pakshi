import { useWords } from "../../i18n/words.ts";
import { canBookWith, type Couriers } from "../../shop/couriers/data.ts";
import type { Delivery, Location } from "./data.ts";
import { words } from "./words.ts";

/** Whether buyers can be offered this method from there. */
export const canUse = (location: Location | undefined, collects: boolean) =>
  Boolean(location?.active && location.address && (!collects || location.pickup));

interface Shipping {
  readonly locations: readonly Location[];
  readonly couriers: Couriers | undefined;
}

/** Gives a function that says why no buyer is offered a method, wherever they live. */
export function useProblemOf({ locations, couriers }: Shipping) {
  const { problems } = useWords(words);
  return ({ location: id, collects, carrier }: Delivery) => {
    if (id && locations.length) {
      const location = locations.find((one) => one.id === id);
      if (!canUse(location, collects)) {
        if (!location?.active) return problems.closed(location?.name ?? id);
        return location.address
          ? problems.noPickup(location.name)
          : problems.noAddress(location.name);
      }
    }
    if (!carrier || !couriers) return undefined;
    const courier = couriers.couriers.find((one) => one.id === carrier.courier);
    if (!courier) return problems.noCourier(carrier.courier);
    if (!couriers.sender) return problems.noSender;
    if (!couriers.boxes.some((box) => box.id === carrier.box)) return problems.noBox;
    return canBookWith(courier) ? undefined : problems.courierDown(courier.title);
  };
}
