import type { Choice } from "../form/choice-field.tsx";
import type { Day } from "../form/date-field.tsx";
import { isSame } from "../form/is-same.ts";
import type { Found, SearchFound } from "../form/pick-field.tsx";

/** The first and the last day, both of them included. Without one, it goes on from there. */
export type OpenDays = readonly [Day | null, Day | null];

/** What somebody can narrow a list by. */
export type Filter = {
  readonly name: string;
  readonly label: string;
  /** For a filter with choices whose list can only be asked for one of them. */
  readonly takesOne?: boolean;
} & (
  | {
      readonly kind: "choice";
      readonly choices: readonly Choice[];
      /** What can't be asked for together with a choice, such as "Nothing filled in". */
      readonly alone?: Choice;
    }
  | {
      readonly kind: "days";
      /** What people ask for often, such as "From today". */
      readonly presets?: readonly Choice[];
    }
  /** The bounds are in the smallest unit of the currency. */
  | { readonly kind: "amount"; readonly currency: string }
  | { readonly kind: "number"; readonly unit?: string; readonly decimals?: number }
  /** Records that only the server knows, such as the class of a booking. */
  | { readonly kind: "pick"; readonly search: SearchFound }
);

/**
 * Any of these choices, or everything between two bounds, of which one can be missing. What was
 * picked has its name with it, so that a list from an address can say it.
 */
export type FilterValue =
  | { readonly choices: readonly string[] }
  | { readonly picked: readonly Found[] }
  | { readonly days: OpenDays }
  /** One of the presets, which means other days tomorrow. */
  | { readonly period: string }
  | { readonly from: number | null; readonly to: number | null };

export interface Sort {
  readonly by: string;
  readonly isDescending: boolean;
}

/** What a list shows. It is plain data, so it can be in an address and in a database. */
export interface ListView {
  /** The saved view that it started from. */
  readonly id: string;
  readonly search: string;
  readonly filters: { readonly [name: string]: FilterValue };
  readonly sort: Sort | null;
  /** The columns that show, in their order. Those of the list itself if it is `null`. */
  readonly columns: readonly string[] | null;
}

/** What a saved view keeps. */
export type KeptView = Omit<ListView, "id">;

/** A view with a name, which stands above the list. */
export interface SavedView {
  readonly id: string;
  readonly name: string;
  readonly view: Partial<KeptView>;
  /**
   * What some of the views are about together, such as "Missing in…". They take one place above the
   * list, and `choice` tells them apart there, such as "French".
   */
  readonly group?: { readonly name: string; readonly choice: string } | undefined;
  /** How many there are, if that is worth knowing before somebody opens it. */
  readonly count?: number | undefined;
  /** What it says when it has nothing, such as "Everything is sent". */
  readonly empty?: { readonly title: string; readonly text?: string } | undefined;
  /** What it says in the place of the table when it can't be asked any more, whatever else is chosen. */
  readonly problem?: { readonly title: string; readonly text: string } | undefined;
  /** Whether its number shows beside its name. Only for one that the reader may change. */
  readonly isCounted?: boolean;
  /** Whether the reader may change it. The views that belong to the list itself stay as they are. */
  readonly canChange?: boolean;
}

export const openView = ({ id, view }: SavedView): ListView => ({
  search: "",
  filters: {},
  sort: null,
  columns: null,
  ...view,
  id,
});

export const isViewChanged = (view: ListView, saved: SavedView | undefined) =>
  saved !== undefined && !isSame(view, openView(saved));

/**
 * Whether two views show the same rows. The columns and their order don't matter for that. A saved
 * view can narrow the list by more than its filters say, so another one shows others.
 */
export const showsSameRows = (one: ListView, other: ListView) =>
  isSame([one.id, one.search, one.filters], [other.id, other.search, other.filters]);

/** What somebody chose: some rows, or everything that the view shows except a few. */
export type Selection =
  | { readonly kind: "rows"; readonly ids: readonly string[] }
  | { readonly kind: "matching"; readonly except: readonly string[] };

export const nothingSelected: Selection = { kind: "rows", ids: [] };

export const isSelected = (selection: Selection, id: string) =>
  selection.kind === "rows" ? selection.ids.includes(id) : !selection.except.includes(id);

export const countSelected = (selection: Selection, total: number) =>
  selection.kind === "rows" ? selection.ids.length : total - selection.except.length;

/** Changes what is chosen of the rows on the screen, and leaves those of other pages alone. */
export function selectOnPage(
  selection: Selection,
  page: readonly string[],
  chosen: readonly string[],
): Selection {
  const elsewhere = (ids: readonly string[]) => ids.filter((id) => !page.includes(id));
  return selection.kind === "rows"
    ? { kind: "rows", ids: [...elsewhere(selection.ids), ...chosen] }
    : {
        kind: "matching",
        except: [...elsewhere(selection.except), ...page.filter((id) => !chosen.includes(id))],
      };
}
