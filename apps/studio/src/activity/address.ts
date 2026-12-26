import * as z from "zod/mini";

import { readAddress, type ListAddress } from "../lists/address.ts";

const Thing = z.object({
  kind: z.string(),
  collection: z.nullable(z.string()),
  id: z.string(),
  /** What it is called, so that the page can say it. */
  name: z.string(),
});
export type LoggedThing = z.infer<typeof Thing>;

const Only = z.object({
  thing: z.catch(z.optional(Thing), undefined),
  /** What somebody did to many at once. */
  together: z.catch(z.optional(z.string()), undefined),
});

export interface ActivityAddress extends ListAddress {
  readonly thing?: LoggedThing | undefined;
  readonly together?: string | undefined;
}
export const readActivityAddress = (
  search: Parameters<typeof readAddress>[0],
): ActivityAddress => ({
  ...readAddress(search),
  ...Only.parse(search),
});
