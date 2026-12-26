import type { LinkProps } from "@tanstack/react-router";

import type { Answer } from "../api.ts";
import { linkToRecord } from "../records/link.ts";
import type { Site } from "./site.ts";

export type Place = Answer<"attention.waiting">[number]["opens"];

/** The pages that a module can name, beside the collections of the site. */
const pages = new Map<string, (id: string) => LinkProps>([
  ["orders", () => ({ to: "/shop/orders" })],
  ["order", (id) => ({ to: "/shop/orders/$id", params: { id } })],
  ["stock", () => ({ to: "/shop/stock" })],
  ["deliveries", () => ({ to: "/settings/delivery" })],
  ["invoice", (id) => ({ to: "/payments/invoices/$id", params: { id } })],
  ["issuers", () => ({ to: "/settings/invoices" })],
  ["payments", () => ({ to: "/payments" })],
  ["payment", (id) => ({ to: "/payments/$id", params: { id } })],
  ["subscription", (id) => ({ to: "/payments/memberships/$id", params: { id } })],
  ["team", () => ({ to: "/settings/team" })],
  ["person", (id) => ({ to: "/people/$id", params: { id } })],
]);

/** Where a place is in Studio, or nothing if this person doesn't see that part. */
export function linkToPlace(place: Place, { collections }: Site): LinkProps | undefined {
  const { id = "", show, isWaiting = false } = place;
  if (place.collection === undefined) return pages.get(place.place)?.(id);
  const collection = collections.find(({ name }) => name === place.collection);
  if (!collection) return undefined;
  const { name, made } = collection;
  const isContent = made === "content" || made === "single";
  if (place.place === "entry") return linkToRecord(collection, id);
  if (!isContent) {
    return {
      to: "/records/$collection",
      params: { collection: name },
      search: isWaiting ? { list: "waiting" } : {},
    };
  }
  return {
    to: "/content/$collection",
    params: { collection: name },
    search: show === undefined ? {} : { list: show },
  };
}
