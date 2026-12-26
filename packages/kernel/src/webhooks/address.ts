import type { Said } from "@repo/definition/texts";
import { Site, staffRefusal, Studio } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/** Digits and dots, or anything in brackets, once a browser's rules have been over it. */
const isNumber = /^(?:[\d.]+|\[.*\])$/u;

/**
 * Only a public service by its name. Cloudflare refuses to call an address in numbers and a name that
 * leads into a private network, also if the name leads there later. Here staff hear of it at once.
 */
export const readAddress = Effect.fnUntraced(function* (text: string) {
  const refuse = (says: Said) => staffRefusal("invalid", says);
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null;
  if (url?.protocol !== "https:" || url.port !== "" || url.username || url.password)
    return yield* refuse(forStaff.said("receivers.address"));
  const { hostname } = url;
  if (isNumber.test(hostname) || !hostname.includes("."))
    return yield* refuse(forStaff.said("receivers.name"));
  const own = [(yield* Site).address, (yield* Studio).linkTo("/")].map(
    (one) => new URL(one).hostname,
  );
  if (own.includes(hostname)) return yield* refuse(forStaff.said("receivers.own"));
  return url.href;
});
