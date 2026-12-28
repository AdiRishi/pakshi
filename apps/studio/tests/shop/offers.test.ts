// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";
import type { Market, PricedVariant } from "../../src/shop/pricing/data.ts";
import type { Promotion } from "../../src/shop/pricing/rules.ts";

const pounds = (minor: number) => ({ $money: [minor, "GBP"] as const });
const member: Answer<"staff.me"> = {
  id: "mira",
  name: "Mira",
  email: "mira@example.test",
  role: { id: "prices", label: "Prices" },
  permissions: ["prices.edit", "products.read", "payments.read"],
  getsEmails: false,
  language: "en",
  hasAuthenticator: true,
  isDeveloper: false,
  isLooking: false,
  mustConnect: false,
  needsAuthenticator: false,
};
const site: Answer<"studio.open"> = {
  name: "Tea shop",
  address: "https://tea.example",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  collections: [],
  accounts: null,
  payments: true,
  currencies: ["GBP"],
  invoices: false,
  tax: null,
  webhooks: false,
  shop: { currency: "GBP", deliverTo: ["GB"], hasCouriers: false },
  menus: [],
  reports: [],
  pages: [],
  tiles: [],
  names: {},
  menu: null,
  opensOn: null,
  replace: [],
};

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
type StaffRequest = { [Name in Operation]: { call: Name; input: Question<Name> } }[Operation];

beforeAll(async () => {
  Object.assign(navigator, { locks });
  window.scrollTo = () => {};
  await startTranslations();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Opens a page of Studio on a shop, and gives what staff send it from there. */
function openStudio(
  path: string,
  {
    promotion = summer,
    variants = [],
  }: {
    promotion?: Promotion;
    variants?: readonly PricedVariant[];
  },
) {
  const promotions: Question<"pricing.save_promotion">[] = [];
  const lists: Question<"pricing.save_list">[] = [];
  /** What the shop waits for before it answers a search with this text. */
  const slow = new Map<string, Promise<void>>();
  const answer = ({ call, input }: StaffRequest) => {
    switch (call) {
      case "staff.me":
        return member;
      case "studio.open":
        return site;
      case "staff.views":
      case "attention.waiting":
      case "pricing.groups":
      case "pricing.lists":
        return [];
      case "pricing.readiness":
        return [market];
      case "pricing.promotions":
        return { items: [], nextCursor: null };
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
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    const message: StaffRequest = JSON.parse(init.body);
    if (message.call === "pricing.variants") await slow.get(message.input.search ?? "");
    return Response.json({ ok: answer(message) });
  });
  history.replaceState(null, "", `/studio/${path}`);
  render(createElement(App));
  return { promotions, lists, slow };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: RegExp | string, value: string) => {
  const field = screen.getByRole("textbox", { name: label });
  fireEvent.input(field, { target: { value } });
  fireEvent.blur(field);
};

const replacing = async (used: number) => {
  const sent = openStudio("shop/promotions/new?from=summer", { promotion: { ...summer, used } });
  await screen.findByText(/SUMMER stops working/u, {}, { timeout: 4000 });
  type(/^Code/u, "autumn");
  return sent;
};

it("asks staff for the limit of the new code when the old one is used up", async () => {
  const { promotions } = await replacing(100);
  expect(screen.queryByRole("radio", { name: /has left/u })).toBeNull();
  press("Replace the code");
  await screen.findAllByText("This is needed.");
  expect(document.activeElement).toBe(screen.getByRole("radiogroup", { name: "Uses in all" }));
  fireEvent.click(screen.getByRole("radio", { name: "A new limit" }));
  type(/^New limit/u, "25");
  press("Replace the code");
  await waitFor(() => expect(promotions).toHaveLength(1), { timeout: 4000 });
  expect(promotions).toMatchObject([
    { code: "AUTUMN", most: 25, replaces: { id: "summer", uses: "new" } },
  ]);
});

it("leaves it to the shop to count what the old code has left", async () => {
  const { promotions } = await replacing(40);
  screen.getByRole("radio", { name: /now 60 of 100/u, checked: true });
  press("Replace the code");
  await waitFor(() => expect(promotions).toHaveLength(1), { timeout: 4000 });
  expect(promotions).toMatchObject([{ most: null, replaces: { uses: "remaining" } }]);
});

it.each([
  { has: "priced variants behind many without a price", size: 1500, from: 700, listed: 800 },
  { has: "more than a list can take", size: 1200, from: 0, listed: 1000 },
])("adds all products of a shop with $has", async ({ size, from, listed }) => {
  const variants = catalogue(size, (at) => at >= from);
  const { lists } = openStudio("shop/price-lists/new", { variants });
  await screen.findByRole("button", { name: "Add all products" }, { timeout: 4000 });
  type(/^Name/u, "Wholesale");
  press("Add all products");
  await screen.findByText(/^Percent below/u, {}, { timeout: 4000 });
  expect(screen.queryByText(/A list can have 1,000 prices/u) !== null).toBe(size - from > listed);
  type(/^Percent below/u, "40");
  press(`Set the ${listed.toLocaleString("en")} empty prices`);
  press("Create price list");
  await waitFor(() => expect(lists).toHaveLength(1), { timeout: 4000 });
  expect(new Set(lists[0]?.prices.map(({ variant }) => variant))).toEqual(
    new Set(variants.slice(from, from + listed).map(({ variant }) => variant)),
  );
  expect(lists[0]?.prices.every(({ price }) => price.$money[0] === 1200)).toBe(true);
});

const shirts = ["Red", "Blue", "Green"].map((colour, at) => ({
  ...catalogue(1)[0]!,
  variant: colour,
  options: { Colour: colour, Size: String(at) },
}));

it.each([
  { when: "its results show", isWaiting: false },
  { when: "a newer search is still under way", isWaiting: true },
])("adds only the variants that a search found when $when", async ({ isWaiting }) => {
  const { lists, slow } = openStudio("shop/price-lists/new", { variants: shirts });
  const search = await screen.findByRole("combobox", { name: "Add a product" }, { timeout: 4000 });
  type(/^Name/u, "Red sale");
  fireEvent.focus(search);
  fireEvent.input(search, { target: { value: "red" } });
  const found = await screen.findByRole("option", { name: /1 variant/u }, { timeout: 4000 });
  if (isWaiting) {
    slow.set("shirt", new Promise(() => {}));
    fireEvent.input(search, { target: { value: "shirt" } });
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  fireEvent.click(found);
  await screen.findByRole("textbox", { name: "List price of Shirt 0, Red, 0" }, { timeout: 4000 });
  expect(screen.queryByRole("textbox", { name: /List price of .*Blue/u })).toBeNull();
  type("List price of Shirt 0, Red, 0", "12");
  press("Create price list");
  await waitFor(() => expect(lists).toHaveLength(1), { timeout: 4000 });
  expect(lists[0]?.prices).toEqual([{ variant: "Red", price: pounds(1200) }]);
});
