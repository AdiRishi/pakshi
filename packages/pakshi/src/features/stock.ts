import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";
import { showPage } from "../data/pages.ts";
import type { Page } from "../data/reads.ts";
import type { Scope } from "../scope.ts";

type StockCall = Extract<SiteCall, { readonly _tag: `stock.${string}` }>;
declare const contracts: {
  [Call in StockCall as Call["_tag"]]: {
    input: Decoded<Call["payloadSchema"]["Encoded"]>;
    output: Decoded<Call["successSchema"]["Encoded"]>;
  };
};

// As in the staff client, the spread makes TypeScript emit plain types instead of the RPC schemas.
const operations = () => ({ ...contracts });
type Calls = ReturnType<typeof operations>;
type Method<Name extends keyof Calls> = (
  input: Calls[Name]["input"],
) => Promise<Calls[Name]["output"]>;

type Standing = Calls["stock.of"]["output"][number];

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
  /** Read `site.system.shop.stock.item({ item })` for every variant that uses this stock item. */
  readonly item: string;
  /** Positive for pieces added and negative for pieces taken. A count can confirm the same number. */
  readonly units: number;
  readonly reason: Movement["reason"];
  readonly orderId: string | null;
}

type Movement = Omit<Calls["stock.history"]["output"]["items"][number], "at"> & {
  readonly at: Date;
};

interface FindStock<T extends boolean = boolean> {
  readonly limit: number;
  readonly cursor?: string | null;
  readonly total?: T;
  /** "warnings" shows low stock. "low" also includes sizes nobody counted yet. */
  readonly show?: "all" | "low" | "out" | "warnings";
  readonly search?: string;
}

type Item = Calls["stock.item"]["output"];
interface FindItems<T extends boolean = boolean> {
  readonly limit: number;
  readonly cursor?: string | null;
  readonly total?: T;
  /** "uncounted" has no count yet, which isn't the same as "out". */
  readonly show?: "all" | "low" | "out" | "uncounted" | "expected";
  /** What is or arrives there. Together with "uncounted", what has no count there. */
  readonly location?: string;
  readonly search?: string;
}

export interface Stock {
  readonly createItem: Method<"stock.create_item">;
  readonly item: Method<"stock.item">;
  /** Physical items with their pieces at every location, including components that nobody buys alone. */
  items<T extends boolean = false>(
    options: FindItems<T>,
  ): Promise<Page<Item, T> & { readonly usual: number }>;
  /** Orders that still need this item. */
  readonly commitments: Method<"stock.commitments">;
  /** Add or take off pieces at one location, and say why. */
  readonly adjust: Method<"stock.adjust">;
  readonly countLevel: Method<"stock.count_level">;
  readonly expected: Method<"stock.expected">;
  readonly expect: Method<"stock.expect">;
  readonly reschedule: Method<"stock.reschedule">;
  readonly arrive: Method<"stock.arrive">;
  readonly transfer: Method<"stock.transfer">;
  readonly receiveTransfer: Method<"stock.receive_transfer">;
  readonly transfers: Method<"stock.transfers">;
  readonly reserve: Method<"stock.reserve">;
  readonly release: Method<"stock.release">;
  readonly reservations: Method<"stock.reservations">;
  readonly components: Method<"stock.components">;
  readonly setComponents: Method<"stock.set_components">;
  locations(): Promise<Calls["stock.locations"]["output"]>;
  /** Use revision zero to add a warehouse or pickup site. */
  readonly saveLocation: Method<"stock.save_location">;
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
  /** Adds a delivery to the main location. */
  receive(delivery: Delivery): Promise<void>;
  /** Takes stock from the main location. Use "sold" for a till sale even if it leaves a shortage. Loss and damage cannot exceed this shelf. */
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
  items: async <T extends boolean>({
    show = "all",
    search,
    cursor = null,
    total,
    ...options
  }: FindItems<T>) => {
    const page = await ask("stock.items", {
      ...options,
      show,
      search: search ?? null,
      cursor,
      ...(total && { total }),
    });
    return { ...showPage<Item, T>(page), usual: page.usual };
  },
  commitments: (options) => ask("stock.commitments", options),
  adjust: (options) => ask("stock.adjust", options),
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
