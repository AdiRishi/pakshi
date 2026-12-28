import type { Input } from "@repo/module/contract";
import type { ImageValue } from "@repo/module/site";

import type { Answer, SiteCall } from "../calling/calls.ts";
import { showPage } from "../data/pages.ts";
import type { Page } from "../data/reads.ts";
import type { Scope } from "../scope.ts";

interface Standing {
  readonly product: string;
  readonly variant: string;
  readonly title: string;
  readonly options: Readonly<Record<string, string>>;
  readonly sku: string | null;
  readonly image: ImageValue | null;
  readonly isOnSale: boolean;
  /** Until the first count or delivery nobody can buy it. */
  readonly isCounted: boolean;
  /** Pass this with the shelf count. Another count changes the revision. */
  readonly revision: number;
  /** Warn below this many free units. `null` uses the shop's usual number. */
  readonly lowAt: number | null;
  readonly isLow: boolean;
  /** Includes pieces promised to orders. `null` means it never runs out. */
  readonly onShelf: number | null;
  readonly promised: number;
  /** What remains after orders. A negative number means some orders have to wait. */
  readonly free: number | null;
  /** Of the free pieces, how many are reserved for buyers at checkout. */
  readonly held: number;
}

interface Correction {
  /** Use a unique name for each change across the shop. Repeat it when retrying the same change. */
  readonly once: string;
  readonly note?: string;
}
interface Count extends Correction {
  readonly changes: readonly {
    readonly product: string;
    readonly variant: string;
    /** The revision read with `from`, or zero for a new variant. */
    readonly revision: number;
    readonly from: number | null;
    readonly to: number | null;
  }[];
}
interface Delivery extends Correction {
  readonly things: readonly { readonly variant: string; readonly units: number }[];
}
interface TakenOut extends Delivery {
  readonly reason: "damaged" | "lost" | "sold";
}

export interface StockChange {
  readonly variant: string;
  /** Positive for pieces added and negative for pieces taken. A count can confirm the same number. */
  readonly units: number;
  readonly reason:
    | TakenOut["reason"]
    | "counted"
    | "received"
    | "ordered"
    | "cancelled"
    | "returned"
    | "parcel"
    | "endless";
  readonly orderId: string | null;
}

interface Movement {
  readonly reason: StockChange["reason"];
  readonly id: number;
  /** The change in free stock. Zero while stock stays unlimited. */
  readonly units: number;
  /** How many were free after this change. */
  readonly free: number | null;
  readonly order: { readonly id: string; readonly number: string | null } | null;
  readonly at: Date;
  readonly note: string | null;
  /** The member of staff, or `null` for a buyer or the site's code. */
  readonly by: string | null;
}

interface FindStock<T extends boolean = boolean> {
  readonly limit: number;
  readonly cursor?: string | null;
  readonly total?: T;
  /** "warnings" shows low stock. "low" also includes sizes nobody counted yet. */
  readonly show?: "all" | "low" | "out" | "warnings";
  readonly search?: string;
}

export interface Stock {
  locations(): Promise<Answer<"stock.locations">>;
  /** Use revision zero to add a warehouse or pickup site. */
  saveLocation(
    location: Input<SiteCall, "stock.save_location">,
  ): Promise<Answer<"stock.save_location">>;
  /** All sizes of up to 100 products, including sizes no longer on sale. */
  of(which: { readonly products: readonly string[] }): Promise<readonly Standing[]>;
  /** Sizes on sale. Search by name, SKU or barcode. */
  list<T extends boolean = false>(
    options: FindStock<T>,
  ): Promise<Page<Standing, T> & { readonly usual: number }>;
  /** Set the shop's usual warning number, exceptions for up to 100 sizes, or both. Clear an exception with `null`. */
  setWarnings(settings: {
    readonly usual?: number;
    readonly changes: readonly { readonly variant: string; readonly lowAt: number | null }[];
  }): Promise<void>;
  /** Pass the last `onShelf` as `from` and what you counted as `to`. Only the difference counts. A newer count causes a "condition" refusal. Use `null` for goods that never run out. */
  count(count: Count): Promise<void>;
  /** Adds a delivery to the shelf. */
  receive(delivery: Delivery): Promise<void>;
  /** Use "sold" for a sale elsewhere, even when it leaves fewer than zero. Loss or damage below zero is refused. */
  takeOut(change: TakenOut): Promise<void>;
  /** The latest changes first. Pass `nextCursor` as `cursor` for the rest. */
  history(which: { readonly variant: string; readonly cursor?: number | null }): Promise<{
    readonly items: readonly Movement[];
    readonly nextCursor: number | null;
  }>;
}

export const stockClient = ({ ask }: Scope): Stock => ({
  locations: () => ask("stock.locations", {}),
  saveLocation: (location) => ask("stock.save_location", location),
  of: ({ products }) => ask("stock.of", { products }),
  list: async <T extends boolean>({
    show = "all",
    search,
    cursor = null,
    limit,
    total,
  }: FindStock<T>) => {
    const page = await ask("stock.list", {
      show,
      search: search ?? null,
      limit,
      cursor,
      ...(total && { total }),
    });
    return { ...showPage<Standing, T>(page), usual: page.usual };
  },
  setWarnings: (settings) => ask("stock.set_warnings", settings),
  count: (count) => ask("stock.count", count),
  receive: (delivery) => ask("stock.receive", delivery),
  takeOut: (change) => ask("stock.take_out", change),
  history: async ({ variant, cursor = null }) => {
    const { items, nextCursor } = await ask("stock.history", { variant, cursor });
    return { items: items.map(({ at, ...move }) => ({ ...move, at: new Date(at) })), nextCursor };
  },
});
