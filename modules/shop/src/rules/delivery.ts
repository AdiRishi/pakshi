/** Lists of regions or postcodes: only these, or all except these. */
export interface Among {
  readonly only?: readonly string[];
  readonly except?: readonly string[];
}

/** Where a way of delivery goes. Regions are codes such as "HI". */
export interface Zone {
  readonly countries: readonly string[];
  readonly regions: Among;
  /** "302*" for a start, "400001..400104" for a range of numbers, or the whole code. */
  readonly postcodes: Among;
}

export interface DeliveryOption {
  readonly id: string;
  readonly title: string;
  readonly zone: Zone;
  /** One price, or a price by weight. A cart heavier than the last line can't take it. */
  readonly price:
    | { readonly flat: number }
    | { readonly byWeight: readonly { readonly upToGrams: number; readonly price: number }[] };
  /** What the things have to cost, after discounts, for it to be free. */
  readonly freeFrom: number | null;
  /** Not for things with one of these tags, such as fuel on a plane. */
  readonly notFor: readonly string[];
}

export interface ToDeliver {
  readonly to: {
    readonly country: string;
    readonly region: string | null;
    readonly postcode: string;
  };
  readonly things: readonly {
    readonly id: string;
    readonly grams: number;
    readonly quantity: number;
    readonly tags: readonly string[];
  }[];
  readonly subtotal: number;
}

const tidy = (postcode: string) => postcode.replaceAll(/[\s-]+/g, "").toUpperCase();

/**
 * Whether a postcode fits a pattern. Spaces and hyphens don't count, so "00-950" is Warsaw's code and
 * no range. A range compares the first digits, so a ZIP code with four more digits fits. A start
 * that ends in a letter needs a digit after it: "B*" is Birmingham and not Belfast's "BT".
 */
export function fitsPostcode(pattern: string, postcode: string): boolean {
  const code = tidy(postcode);
  const [low, high] = pattern.split("..");
  if (low !== undefined && high !== undefined) {
    const start = code.slice(0, low.length);
    return /^\d+$/.test(start) && Number(low) <= Number(start) && Number(start) <= Number(high);
  }
  if (!pattern.endsWith("*")) return code === tidy(pattern);
  const start = tidy(pattern.slice(0, -1));
  return code.startsWith(start) && (/\d$/.test(start) || /^\d/.test(code.slice(start.length)));
}

const isAmong = (among: Among, fits: (one: string) => boolean) =>
  (!among.only || among.only.some(fits)) && !(among.except ?? []).some(fits);

const reaches = ({ countries, regions, postcodes }: Zone, to: ToDeliver["to"]) =>
  countries.includes(to.country) &&
  isAmong(regions, (region) => region === to.region) &&
  isAmong(postcodes, (pattern) => fitsPostcode(pattern, to.postcode));

/**
 * The ways that can take this cart to this address, each with its price. If none can, `blockedBy`
 * names the things that no way to that address takes, so the buyer reads which one to remove.
 * It is empty when nothing goes to the address at all, or the cart is too heavy.
 */
export function deliveriesFor(options: readonly DeliveryOption[], cart: ToDeliver) {
  const there = options.filter((option) => reaches(option.zone, cart.to));
  const grams = cart.things.reduce((all, thing) => all + thing.grams * thing.quantity, 0);
  const refusedBy = (option: DeliveryOption) =>
    cart.things.filter((thing) => thing.tags.some((tag) => option.notFor.includes(tag)));
  const offered = there.flatMap((option) => {
    if (refusedBy(option).length) return [];
    const usual =
      "flat" in option.price
        ? option.price.flat
        : option.price.byWeight.find((tier) => grams <= tier.upToGrams)?.price;
    if (usual === undefined) return [];
    const isFree = option.freeFrom !== null && cart.subtotal >= option.freeFrom;
    return [{ id: option.id, title: option.title, price: isFree ? 0 : usual }];
  });
  const blockedBy = offered.length
    ? []
    : cart.things.filter(
        (thing) => there.length > 0 && there.every((option) => refusedBy(option).includes(thing)),
      );
  return { offered, blockedBy: blockedBy.map((thing) => thing.id) };
}
