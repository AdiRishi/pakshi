import type { Input } from "@repo/module/contract";

import type { CallResult, SiteCall } from "../calling/calls.ts";
import { showPage } from "../data/pages.ts";
import type { Page } from "../data/reads.ts";
import type { Scope } from "../scope.ts";

type Standing = CallResult<"stock.of">[number];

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
  readonly reason: Movement["reason"];
  readonly orderId: string | null;
}

type Movement = Omit<CallResult<"stock.history">["items"][number], "at"> & { readonly at: Date };

interface FindStock<T extends boolean = boolean> {
  readonly limit: number;
  readonly cursor?: string | null;
  readonly total?: T;
  /** "warnings" shows low stock. "low" also includes sizes nobody counted yet. */
  readonly show?: "all" | "low" | "out" | "warnings";
  readonly search?: string;
}

export interface Stock {
  createItem(
    options: Input<SiteCall, "stock.create_item">,
  ): Promise<CallResult<"stock.create_item">>;
  item(options: Input<SiteCall, "stock.item">): Promise<CallResult<"stock.item">>;
  countLevel(
    options: Input<SiteCall, "stock.count_level">,
  ): Promise<CallResult<"stock.count_level">>;
  expected(options: Input<SiteCall, "stock.expected">): Promise<CallResult<"stock.expected">>;
  expect(options: Input<SiteCall, "stock.expect">): Promise<CallResult<"stock.expect">>;
  reschedule(options: Input<SiteCall, "stock.reschedule">): Promise<CallResult<"stock.reschedule">>;
  arrive(options: Input<SiteCall, "stock.arrive">): Promise<CallResult<"stock.arrive">>;
  transfer(options: Input<SiteCall, "stock.transfer">): Promise<CallResult<"stock.transfer">>;
  receiveTransfer(
    options: Input<SiteCall, "stock.receive_transfer">,
  ): Promise<CallResult<"stock.receive_transfer">>;
  transfers(options: Input<SiteCall, "stock.transfers">): Promise<CallResult<"stock.transfers">>;
  reserve(options: Input<SiteCall, "stock.reserve">): Promise<CallResult<"stock.reserve">>;
  release(options: Input<SiteCall, "stock.release">): Promise<CallResult<"stock.release">>;
  reservations(
    options: Input<SiteCall, "stock.reservations">,
  ): Promise<CallResult<"stock.reservations">>;
  components(which: Input<SiteCall, "stock.components">): Promise<CallResult<"stock.components">>;
  setComponents(settings: Input<SiteCall, "stock.set_components">): Promise<void>;
  locations(): Promise<CallResult<"stock.locations">>;
  /** Use revision zero to add a warehouse or pickup site. */
  saveLocation(
    location: Input<SiteCall, "stock.save_location">,
  ): Promise<CallResult<"stock.save_location">>;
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
  history(
    which: ({ readonly variant: string } | { readonly item: string }) & {
      readonly cursor?: number | null;
    },
  ): Promise<{
    readonly items: readonly Movement[];
    readonly nextCursor: number | null;
  }>;
}

export const stockClient = ({ ask }: Scope): Stock => ({
  createItem: (options) => ask("stock.create_item", options),
  item: (options) => ask("stock.item", options),
  countLevel: (options) => ask("stock.count_level", options),
  expected: (options) => ask("stock.expected", options),
  expect: (options) => ask("stock.expect", options),
  reschedule: (options) => ask("stock.reschedule", options),
  arrive: (options) => ask("stock.arrive", options),
  transfer: (options) => ask("stock.transfer", options),
  receiveTransfer: (options) => ask("stock.receive_transfer", options),
  transfers: (options) => ask("stock.transfers", options),
  reserve: (options) => ask("stock.reserve", options),
  release: (options) => ask("stock.release", options),
  reservations: (options) => ask("stock.reservations", options),
  components: (which) => ask("stock.components", which),
  setComponents: (settings) => ask("stock.set_components", settings),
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
  history: async ({ cursor = null, ...which }) => {
    const { items, nextCursor } = await ask("stock.history", { ...which, cursor });
    return { items: items.map(({ at, ...move }) => ({ ...move, at: new Date(at) })), nextCursor };
  },
});
