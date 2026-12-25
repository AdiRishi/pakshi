import type { LinkProps } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import type { Site } from "../shell/site.ts";

/** An email that failed is here some seconds after somebody pressed a button that sends it. */
export const attentionQuery = {
  ...ask("attention.list", {}),
  staleTime: 0,
  refetchInterval: 15_000,
};
export type Item = Answer<"attention.list">[number];

export const keyOf = ({ section, title, opens, at, failedJobs }: Item) =>
  failedJobs?.ids[0] ?? [section, title, JSON.stringify(opens), at].join(" ");

/** Where an item leads, or nothing if this person doesn't see that part. */
export function linkOf({ opens }: Item, { collections }: Site): LinkProps | undefined {
  if (!opens) return undefined;
  if (opens.place === "orders") return { to: "/shop/orders" };
  if (opens.place === "stock") return { to: "/shop/stock" };
  if (opens.place === "deliveries") return { to: "/settings/delivery" };
  if (opens.place === "payments") return { to: "/payments" };
  if (opens.place === "payment") return { to: "/payments/$id", params: { id: opens.id } };
  if (opens.place === "subscription")
    return { to: "/payments/memberships/$id", params: { id: opens.id } };
  const collection = collections.find(({ name }) => name === opens.collection);
  if (!collection) return undefined;
  const { name, made } = collection;
  const id = opens.place === "entry" ? opens.id : undefined;
  if (made === "form")
    return id === undefined
      ? { to: "/messages/$form", params: { form: name } }
      : { to: "/messages/$form/$id", params: { form: name, id } };
  if (made === "records")
    return id === undefined
      ? {
          to: "/records/$collection",
          params: { collection: name },
          search: opens.place === "collection" && opens.where ? { where: opens.where } : {},
        }
      : { to: "/records/$collection/$id", params: { collection: name, id } };
  return id === undefined
    ? {
        to: "/content/$collection",
        params: { collection: name },
        search: opens.place === "collection" && opens.show !== "all" ? { show: opens.show } : {},
      }
    : { to: "/content/$collection/$id", params: { collection: name, id } };
}
