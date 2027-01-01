import { readPlace } from "@repo/addresses";
import { hashKey, type QueryClient } from "@tanstack/react-query";

import { locationsQuery, type Location } from "../../shop/stock/items.ts";
import { placeFormQuery } from "../delivery/data.ts";

/** A lost reply can only account for the next revision, with the address as the shop writes it. */
export async function wasSaved(client: QueryClient, wanted: Location) {
  const all = await client.query({ ...locationsQuery, staleTime: 0 });
  const stored = all.find((one) => one.id === wanted.id);
  if (!stored || stored.revision !== wanted.revision + 1) return false;

  let { address } = wanted;
  if (address) {
    const form = await client.query(placeFormQuery(address.country));
    address = { ...address, ...readPlace(form, address).place };
  }
  return hashKey([stored]) === hashKey([{ ...wanted, address, revision: stored.revision }]);
}
