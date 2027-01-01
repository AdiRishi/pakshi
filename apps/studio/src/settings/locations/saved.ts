import { type PlaceForm, readPlace } from "@repo/addresses";
import { hashKey, type QueryClient } from "@tanstack/react-query";

import { locationsQuery, type Location } from "../../shop/stock/items.ts";
import { placeFormQuery } from "../delivery/data.ts";

/** A lost reply can only account for the next revision, with the address as the shop writes it. */
export function isStored(wanted: Location, stored: Location, form: PlaceForm | undefined) {
  if (stored.revision !== wanted.revision + 1) return false;
  const address =
    wanted.address && form
      ? { ...wanted.address, ...readPlace(form, wanted.address).place }
      : wanted.address;
  return hashKey([stored]) === hashKey([{ ...wanted, address, revision: stored.revision }]);
}

export async function wasSaved(client: QueryClient, wanted: Location) {
  const all = await client.query({ ...locationsQuery, staleTime: 0 });
  const stored = all.find((one) => one.id === wanted.id);
  if (!stored) return false;
  const form = wanted.address
    ? await client.query(placeFormQuery(wanted.address.country))
    : undefined;
  return isStored(wanted, stored, form);
}
