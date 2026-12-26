import type { ImageValue } from "@repo/module/site";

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

interface Movement extends Omit<StockChange, "variant" | "orderId"> {
  readonly id: number;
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
  readonly show?: "all" | "low" | "out";
  readonly search?: string;
}

export interface Stock {
  /** All sizes of up to 100 products, including sizes no longer on sale. */
  of(which: { readonly products: readonly string[] }): Promise<readonly Standing[]>;
  /** Sizes on sale. Search by name, SKU or barcode. */
  list<T extends boolean = false>(options: FindStock<T>): Promise<Page<Standing, T>>;
  /** Pass the last `onShelf` as `from` and what you counted as `to`. Only the difference counts. Use `null` for goods that never run out. */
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
  of: ({ products }) => ask("stock.of", { products }),
  list: async <T extends boolean>({
    show = "all",
    search,
    cursor = null,
    limit,
    total,
  }: FindStock<T>) =>
    showPage<Standing, T>(
      await ask("stock.list", {
        show,
        search: search ?? null,
        limit,
        cursor,
        ...(total && { total }),
      }),
    ),
  count: (count) => ask("stock.count", count),
  receive: (delivery) => ask("stock.receive", delivery),
  takeOut: (change) => ask("stock.take_out", change),
  history: async ({ variant, cursor = null }) => {
    const { items, nextCursor } = await ask("stock.history", { variant, cursor });
    return { items: items.map(({ at, ...move }) => ({ ...move, at: new Date(at) })), nextCursor };
  },
});
