import type { Location } from "../../shop/stock/items.ts";

/** Whether the shop has what somebody saved. It writes a postcode its own way, so that can differ. */
export const isSaved = (now: Location, wanted: Location) =>
  now.id === wanted.id &&
  now.revision === wanted.revision + 1 &&
  now.name === wanted.name &&
  now.active === wanted.active &&
  now.pickup === wanted.pickup &&
  now.instructions === wanted.instructions &&
  now.address?.line1 === wanted.address?.line1 &&
  now.address?.city === wanted.address?.city &&
  now.address?.country === wanted.address?.country &&
  squeezed(now.address?.postcode) === squeezed(wanted.address?.postcode);

const squeezed = (text = "") => text.replaceAll(/[\s-]/gu, "").toUpperCase();
