import type { LinkProps } from "@tanstack/react-router";

import type { Answer } from "../api.ts";
import { linkToRecord } from "../records/link.ts";
import type { Site } from "./site.ts";

/** An explicit visit to Home bypasses the first page chosen for the role. */
export const homeLink = ({ opensOn }: Site) =>
  ({ to: "/", ...(opensOn !== null && { search: { home: true } }) }) as const;

export type Place = Answer<"attention.waiting">[number]["opens"];

/** The pages that a module can name, beside the collections of the site. */
const pages = new Map<string, (id: string) => LinkProps>([
  ["orders", () => ({ to: "/orders" })],
  ["order", (id) => ({ to: "/orders/$order", params: { order: id } })],
  ["stock", () => ({ to: "/inventory" })],
  ["deliveries", () => ({ to: "/settings/delivery" })],
  ["invoice", (id) => ({ to: "/payments/invoices/$id", params: { id } })],
  ["invoices", () => ({ to: "/payments/invoices" })],
  ["taxes", () => ({ to: "/settings/tax" })],
  ["issuers", () => ({ to: "/settings/invoices" })],
  ["payments", () => ({ to: "/payments" })],
  ["payment", (id) => ({ to: "/payments/$id", params: { id } })],
  ["payout", (id) => ({ to: "/payments/payouts/$id", params: { id } })],
  ["subscription", (id) => ({ to: "/payments/memberships/$id", params: { id } })],
  ["team", () => ({ to: "/settings/team" })],
  ["person", (id) => ({ to: "/people/$id", params: { id } })],
  ["medium", (id) => ({ to: "/media/$id", params: { id } })],
  ["menu", (id) => ({ to: "/menus/$name", params: { name: id } })],
  ["old_address", () => ({ to: "/old-addresses" })],
  ["member", () => ({ to: "/settings/team" })],
  ["role", (id) => ({ to: "/settings/roles/$id", params: { id } })],
  ["ways_to_pay", (id) => ({ to: id === "deposit" ? "/settings/ways" : "/settings/ways/cash" })],
  ["delivery", (id) => ({ to: "/settings/delivery/$id", params: { id } })],
  ["market", (id) => ({ to: "/settings/markets/$id", params: { id } })],
  ["price_list", (id) => ({ to: "/shop/price-lists/$id", params: { id } })],
  ["promotion", (id) => ({ to: "/shop/promotions/$id", params: { id } })],
  ["zone", (id) => ({ to: "/settings/delivery/zones/$id", params: { id } })],
  ["receiver", (id) => ({ to: "/settings/apps/$name", params: { name: id } })],
  ["email", (id) => ({ to: "/emails/$id", params: { id } })],
]);

type Thing = Omit<NonNullable<Answer<"activity.list">["items"][number]["thing"]>, "isGone">;

/** Where something is that somebody changed, or nothing if it has no page or isn't theirs. */
export function linkToThing({ kind, collection: name, id }: Thing, site: Site) {
  if (id === null) return undefined;
  if (name === null) return pages.get(kind)?.(id);
  const collection = site.collections.find((one) => one.name === name);
  return collection && linkToRecord(collection, id);
}

/** Where a place is in Studio, or nothing if this person doesn't see that part. */
export function linkToPlace(place: Place, { collections }: Site): LinkProps | undefined {
  const { id = "", show, isWaiting = false } = place;
  if (place.collection === undefined) {
    const link = pages.get(place.place)?.(id);
    if (link && place.place === "receiver") return { ...link, search: { fromHome: true } };
    return link && show !== undefined ? { ...link, search: { list: show } } : link;
  }
  const collection = collections.find(({ name }) => name === place.collection);
  if (!collection) return undefined;
  const { name, made } = collection;
  const isContent = made === "content" || made === "single";
  if (place.place === "entry") return linkToRecord(collection, id);
  if (place.place === "form_settings")
    return { to: "/records/$collection/settings", params: { collection: name } };
  if (!isContent) {
    return {
      to: "/records/$collection",
      params: { collection: name },
      search: isWaiting ? { list: "waiting" } : show === undefined ? {} : { list: show },
    };
  }
  return {
    to: "/content/$collection",
    params: { collection: name },
    search: show === undefined ? {} : { list: show },
  };
}
