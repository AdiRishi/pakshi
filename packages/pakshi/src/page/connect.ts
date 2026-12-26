import type { ValueObject } from "@repo/module/site";

import { about, type Served } from "./call.ts";

/*
 * The Vite plugin adds a server function of TanStack Start to every query and action. That one makes the
 * address, checks where a request comes from, and reads and writes what goes over the network.
 */

interface PageFunction {
  readonly [about]: Served;
}

/**
 * Tells a query or an action where it stands in the site. One that a page uses also has a server
 * function, and so an address for the browser.
 */
export function connect(
  one: PageFunction,
  place: Pick<Served, "file" | "name">,
  serverFunction?: { readonly url: string },
) {
  Object.assign(one[about], place, serverFunction && { url: serverFunction.url });
}

/** Answers a browser. */
export const serve = (one: PageFunction, data: ValueObject | FormData | undefined) =>
  one[about].serve(data);
