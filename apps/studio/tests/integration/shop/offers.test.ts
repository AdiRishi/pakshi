import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import type { Market, PricedVariant } from "../../../src/shop/pricing/data.ts";
import type { PriceList, Promotion } from "../../../src/shop/pricing/rules.ts";
import { member, renderStudio, site, type StaffRequest } from "../studio.tsx";

const pounds = (minor: number) => ({ $money: [minor, "GBP"] as const });
const market: Market = {
  id: "default",
  name: "GBP",
  currency: "GBP",
  revision: 0,
  isOpen: true,
  state: "selling",
  published: 1,
  priced: 1,
  countries: [{ country: "GB", delivery: "all", tax: [], regions: [], isServed: true }],
  online: "works",
  cash: false,
};
const japan: Market = { ...market, id: "japan", name: "Japan", currency: "JPY", revision: 1 };
const yen = (minor: number) => ({ $money: [minor, "JPY"] as const });
const summer: Promotion = {
  id: "summer",
  market: "default",
  revision: 3,
  code: "SUMMER",
  takes: { percent: 10 },
  group: null,
  combineWithLists: false,
  least: null,
  from: null,
  until: null,
  most: 100,
  used: 100,
  standing: "used_up",
};
/** So many variants, twelve to a product. Those that `isPriced` leaves out have no price here. */
const catalogue = (size: number, isPriced = (at: number) => at >= 0): readonly PricedVariant[] =>
  Array.from({ length: size }, (_, at) => ({
    variant: `v${at}`,
    product: `p${Math.floor(at / 12)}`,
    title: `Shirt ${Math.floor(at / 12)}`,
    options: { Size: String(at % 12) },
    isPublished: true,
    price: isPriced(at) ? pounds(2000) : null,
    usual: pounds(2000),
  }));

type Operation =
  | "staff.me"
  | "studio.open"
  | "staff.views"
  | "attention.waiting"
  | "pricing.readiness"
  | "pricing.groups"
  | "pricing.lists"
  | "pricing.promotions"
  | "pricing.promotion"
  | "pricing.variants"
  | "pricing.save_promotion"
  | "pricing.save_list";
/** Opens a page of Studio on a shop, and gives what staff send it from there. */
function openStudio(
  path: string,
  {
    promotion = summer,
    lists: known = [],
    markets = () => [market],
    variants = [],
    codes = () => ({ items: [], nextCursor: null }),
  }: {
    promotion?: Promotion;
    lists?: readonly PriceList[];
    markets?: () => readonly Market[] | Promise<readonly Market[]>;
    variants?: readonly PricedVariant[];
    codes?: (asked: Question<"pricing.promotions">) => Answer<"pricing.promotions">;
  },
) {
  const promotions: Question<"pricing.save_promotion">[] = [];
  const lists: Question<"pricing.save_list">[] = [];
  const searching = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const answer = ({ call, input }: StaffRequest<Operation>) => {
    switch (call) {
      case "staff.me":
        return { ...member, permissions: ["prices.edit", "products.read", "payments.read"] };
      case "studio.open":
        return { ...site, payments: true, currencies: ["GBP"] };
      case "staff.views":
      case "attention.waiting":
      case "pricing.groups":
        return [];
      case "pricing.lists":
        return known;
      case "pricing.readiness":
        return markets();
      case "pricing.promotions":
        return codes(input);
      case "pricing.promotion":
        return promotion;
      case "pricing.variants": {
        const start = Number(input.cursor);
        const end = start + input.limit;
        const some = variants
          .filter(({ variant }) => input.ids?.includes(variant) ?? true)
          .filter(({ product }) => product === (input.product ?? product))
          .filter(({ title, options }) => {
            const known = [title, ...Object.values(options)].join(" ").toLowerCase().split(" ");
            const wanted = (input.search ?? "").toLowerCase().split(" ");
            return wanted.every((word) => known.some((one) => one.startsWith(word)));
          });
        return {
          items: some.slice(start, end),
          nextCursor: end < some.length ? String(end) : null,
        } satisfies Answer<"pricing.variants">;
      }
      case "pricing.save_promotion":
        promotions.push(input);
        return null;
      case "pricing.save_list":
        lists.push(input);
        return { ...input, revision: 1 };
    }
  };
  renderStudio<Operation>(path, async (message) => {
    if (message.call === "pricing.variants" && message.input.search === "shirt") {
      searching.resolve();
      await release.promise;
    }
    return Response.json({ ok: await answer(message) });
  });
  return { promotions, lists, searching: searching.promise, release: release.resolve };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: RegExp | string, value: string) => {
  const field = screen.getByRole("textbox", { name: label });
  fireEvent.input(field, { target: { value } });
  fireEvent.blur(field);
};

const replacing = async (used: number) => {
  const sent = openStudio("shop/promotions/new?from=summer", {
    promotion: { ...summer, used, standing: used === 100 ? "used_up" : "works" },
  });
  await screen.findByText(/SUMMER stops working/u, {}, { timeout: 4000 });
  type(/^Code/u, "autumn");
  return sent;
};

it("asks staff for the limit of the new code when the old one is used up", async () => {
  const { promotions } = await replacing(100);
  expect(screen.queryByRole("radio", { name: /has left/u })).toBeNull();
  press("Replace the code");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("radiogroup", { name: "Uses in all" })),
  );
  expect(promotions).toEqual([]);
  fireEvent.click(screen.getByRole("radio", { name: "A new limit" }));
  type(/^New limit/u, "25");
  press("Replace the code");
  await waitFor(() =>
    expect(promotions).toMatchObject([
      { code: "AUTUMN", most: 25, replaces: { id: "summer", revision: 3, uses: "new" } },
    ]),
  );
});

it("leaves it to the shop to count what the old code has left", async () => {
  const { promotions } = await replacing(40);
  screen.getByRole("radio", { name: /now 60 of 100/u, checked: true });
  press("Replace the code");
  await waitFor(() =>
    expect(promotions).toMatchObject([
      { code: "AUTUMN", most: null, replaces: { id: "summer", revision: 3, uses: "remaining" } },
    ]),
  );
});

it.each([
  {
    has: "priced variants behind many without a price",
    size: 1500,
    from: 700,
    listed: 800,
    capped: false,
  },
  { has: "more than a list can take", size: 1200, from: 0, listed: 1000, capped: true },
])(
  "saves $listed discounted prices in a shop with $has",
  async ({ size, from, listed, capped }) => {
    const variants = catalogue(size, (at) => at >= from);
    const { lists } = openStudio("shop/price-lists/new", { variants });
    await screen.findByRole("button", { name: "Add all products" }, { timeout: 4000 });
    type(/^Name/u, "Wholesale");
    press("Add all products");
    await screen.findByText(/^Percent below/u, {}, { timeout: 4000 });
    expect(screen.queryByText(/A list can have 1,000 prices/u) !== null).toBe(capped);
    type(/^Percent below/u, "40");
    press(`Set the ${listed.toLocaleString("en")} empty prices`);
    press("Create price list");
    await waitFor(() => expect(lists[0]?.prices).toHaveLength(listed));
    expect(new Set(lists[0]?.prices.map(({ variant }) => variant))).toEqual(
      new Set(variants.slice(from, from + listed).map(({ variant }) => variant)),
    );
    expect(
      lists[0]?.prices.filter(({ price }) => price.$money[0] !== 1200 || price.$money[1] !== "GBP"),
    ).toEqual([]);
  },
);

const shirts = ["Red", "Blue", "Green"].map((colour, at) => ({
  ...catalogue(1)[0]!,
  variant: colour,
  options: { Colour: colour, Size: String(at) },
}));

it("saves only the selected red variant while a broader search is pending", async ({
  onTestFinished,
}) => {
  const { lists, searching, release } = openStudio("shop/price-lists/new", { variants: shirts });
  onTestFinished(() => release());
  const search = await screen.findByRole("combobox", { name: "Add a product" }, { timeout: 4000 });
  type(/^Name/u, "Red sale");
  fireEvent.focus(search);
  fireEvent.input(search, { target: { value: "red" } });
  const found = await screen.findByRole("option", { name: /1 variant/u }, { timeout: 4000 });
  fireEvent.input(search, { target: { value: "shirt" } });
  await searching;
  fireEvent.click(found);
  release();
  await screen.findByRole("textbox", { name: "List price of Shirt 0, Red, 0" }, { timeout: 4000 });
  expect(screen.queryByRole("textbox", { name: /List price of .*Blue/u })).toBeNull();
  type("List price of Shirt 0, Red, 0", "12");
  press("Create price list");
  await waitFor(() => expect(lists[0]?.prices).toEqual([{ variant: "Red", price: pounds(1200) }]));
});

it("keeps the second 01:30 when staff change only the discount", async () => {
  const from = Date.parse("2027-10-31T01:30:55.123Z");
  const { promotions } = openStudio("shop/promotions/summer", {
    promotion: { ...summer, from, used: 1, standing: "works" },
  });
  await screen.findByRole("textbox", { name: /^Percent off/u }, { timeout: 4000 });
  expect(screen.getByRole("option", { name: "UTC+00:00", selected: true })).toBeDefined();
  type(/^Percent off/u, "15");
  press("Save");
  await waitFor(() => expect(promotions[0]?.takes).toMatchObject({ percent: 15 }));
  expect(promotions[0]?.from).toBe(from);
});

it(
  "names the older code that meets a sale behind 50 newer ones, once every page has loaded",
  { timeout: 10_000 },
  async () => {
    const today = Date.now();
    const works = { ...summer, used: 0, standing: "works" } as const;
    const newer = Array.from({ length: 50 }, (_, at) => ({
      ...works,
      id: `flash-${at}`,
      code: `FLASH${at}`,
      until: today - 1,
    }));
    const older = { ...works, id: "loyal", code: "LOYAL", combineWithLists: true };
    let isOffline = true;
    openStudio("shop/price-lists/new", {
      codes: ({ standing, cursor }) => {
        if (standing !== "works") return { items: [], nextCursor: null };
        if (cursor === null) return { items: newer, nextCursor: "page two" };
        if (isOffline) throw new TypeError("The connection was lost");
        return { items: [older], nextCursor: null };
      },
    });
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 8000 });
    expect(screen.queryByText("No code runs at the same time.")).toBeNull();
    isOffline = false;
    fireEvent.click(again);
    await screen.findByText("LOYAL comes off these prices as well.");
  },
);

/** Holds back the answer with the markets, and says when Studio has asked for it. */
function holdMarkets(answer: readonly Market[]) {
  const asked = Promise.withResolvers<void>();
  const held = Promise.withResolvers<readonly Market[]>();
  return {
    asked: asked.promise,
    release: () => held.resolve(answer),
    markets: () => {
      asked.resolve();
      return held.promise;
    },
  };
}
const inYen: Promotion = {
  ...summer,
  market: "japan",
  code: "NATSU",
  takes: { amount: yen(500) },
  used: 1,
  standing: "works",
};
const patiently = { timeout: 10_000 };
const amountOff = { name: /^Amount/u };

it(
  "offers the amounts of a code only once its currency is known",
  { timeout: 30_000 },
  async () => {
    const { markets, asked, release } = holdMarkets([market, japan]);
    const { promotions } = openStudio("shop/promotions/summer", { promotion: inYen, markets });
    await asked;
    expect(screen.queryByRole("textbox", amountOff)).toBeNull();
    release();
    await screen.findByRole("textbox", amountOff, patiently);
    type(/^Amount/u, "25");
    type(/^Smallest order/u, "3000");
    press("Save");
    await waitFor(
      () =>
        expect(promotions).toMatchObject([
          { market: "japan", takes: { amount: yen(25) }, least: yen(3000) },
        ]),
      patiently,
    );
  },
);

it(
  "reads the currency of a market that a colleague added after Studio read the others",
  { timeout: 30_000 },
  async () => {
    const ireland: Market = { ...market, id: "ireland", name: "Ireland", currency: "EUR" };
    const { markets, asked, release } = holdMarkets([market, ireland, japan]);
    let readMarkets: typeof markets | (() => readonly Market[]) = () => [market, ireland];
    const { promotions } = openStudio("shop/promotions", {
      promotion: inYen,
      codes: () => ({ items: [inYen], nextCursor: null }),
      markets: () => readMarkets(),
    });
    await screen.findByRole("columnheader", { name: "Market" }, patiently);
    const code = await screen.findByRole("link", { name: /NATSU/u }, patiently);
    readMarkets = markets;
    fireEvent.click(code);
    await Promise.race([asked, screen.findByRole("textbox", amountOff, patiently)]);
    expect(screen.queryByRole("textbox", amountOff)).toBeNull();
    release();
    await screen.findByRole("textbox", amountOff, patiently);
    type(/^Amount/u, "25");
    press("Save");
    await waitFor(
      () => expect(promotions).toMatchObject([{ takes: { amount: yen(25) } }]),
      patiently,
    );
  },
);

it(
  "opens the price list of a closed market only once its currency is known",
  { timeout: 30_000 },
  async () => {
    const closed: Market = { ...japan, isOpen: false, state: "not_selling" };
    const { markets, asked, release } = holdMarkets([market, closed]);
    const { lists } = openStudio("shop/price-lists/sale", {
      lists: [
        {
          id: "sale",
          name: "Sale",
          market: "japan",
          revision: 1,
          group: null,
          from: null,
          until: null,
          prices: [{ variant: "v0", price: yen(8000) }],
        },
      ],
      variants: [{ ...catalogue(1)[0]!, price: yen(10_000) }],
      markets,
    });
    await asked;
    expect(screen.queryByRole("textbox", { name: /^Name/u })).toBeNull();
    release();
    const price = "List price of Shirt 0, 0";
    await screen.findByRole("textbox", { name: price }, patiently);
    type(price, "2500");
    press("Save");
    await waitFor(
      () => expect(lists[0]?.prices).toEqual([{ variant: "v0", price: yen(2500) }]),
      patiently,
    );
  },
);

it(
  "edits a code of the main market while the others are still loading",
  { timeout: 30_000 },
  async () => {
    const { markets } = holdMarkets([market]);
    const { promotions } = openStudio("shop/promotions/summer", {
      promotion: { ...inYen, market: "default", takes: { amount: pounds(500) } },
      markets,
    });
    await screen.findByRole("textbox", amountOff, patiently);
    type(/^Amount/u, "25");
    press("Save");
    await waitFor(
      () => expect(promotions).toMatchObject([{ takes: { amount: pounds(2500) } }]),
      patiently,
    );
  },
);
