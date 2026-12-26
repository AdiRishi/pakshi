import type { RecordsView } from "@repo/definition";
import { isDay } from "@repo/definition/values";
import * as z from "zod/mini";

import { readAddress, type ListAddress } from "../lists/address.ts";
import type { Collection } from "../shell/site.ts";

export type Look = "table" | "board" | "calendar";

const Looked = z.object({
  look: z.catch(z.optional(z.enum(["table", "board", "calendar"])), undefined),
  /** The day around which a calendar stands. */
  day: z.catch(z.optional(z.string().check(z.refine(isDay))), undefined),
  span: z.catch(z.optional(z.enum(["week", "month"])), undefined),
});
type Looked = z.infer<typeof Looked>;

export interface RecordsAddress extends ListAddress {
  readonly look?: Look | undefined;
  readonly day?: string | undefined;
  readonly span?: "week" | "month" | undefined;
}
export const readRecordsAddress = (search: Parameters<typeof readAddress>[0]): RecordsAddress => ({
  ...readAddress(search),
  ...Looked.parse(search),
});

/** Looks at the list of an address in the same way as another address does. */
export const lookedAt = (address: ListAddress, { look, day, span }: Looked): RecordsAddress => ({
  ...address,
  ...(look && { look }),
  ...(day && { day }),
  ...(span && { span }),
});

const lookOf = (view: RecordsView): Look =>
  view === "table" ? view : "board" in view ? "board" : "calendar";

/** The ways that the site has for these records. The first one opens. */
export function looksOf({ views }: Pick<Collection, "views">): readonly Look[] {
  const looks = views.map(lookOf);
  return looks.includes("table") ? looks : [...looks, "table"];
}

/** The field with the columns of the board. */
export const boardField = ({ views }: Pick<Collection, "views">) =>
  views.flatMap((view) => (view !== "table" && "board" in view ? [view.board] : []))[0];

/** The fields with the beginning and the end. The second one can be missing. */
export const calendarFields = ({ views }: Pick<Collection, "views">) =>
  views.flatMap((view) =>
    view !== "table" && "calendar" in view ? [[view.calendar].flat()] : [],
  )[0] ?? [];
