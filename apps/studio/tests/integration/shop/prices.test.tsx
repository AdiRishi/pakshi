import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Question } from "../../../src/api.ts";
import { AmountInput } from "../../../src/money/amount-input.tsx";
import { FillPrices } from "../../../src/settings/markets/fill-prices.tsx";
import type { Market } from "../../../src/shop/pricing/data.ts";
import { usePriceColumn } from "../../../src/shop/products/price-column.tsx";
import { usePricing } from "../../../src/shop/products/use-pricing.ts";
import { answerStaff } from "../studio.tsx";
import { renderOrderDialog } from "./dialog.tsx";

const pounds = (minor: number) => ({ $money: [minor, "GBP"] as const });
const sizes = ["S", "M", "L"];
const valueOf = (name: string | RegExp) =>
  screen.getByRole<HTMLInputElement>("textbox", { name }).value;

function PriceList() {
  const { columns, choice, footer } = usePriceColumn([{ id: "kite", title: "Kite" }]);
  return (
    <>
      {choice}
      {columns.map(({ name, cell }) => (
        <div key={name}>{cell({ id: "kite", title: "Kite" })}</div>
      ))}
      {footer}
    </>
  );
}

it("pastes a column of prices as one price is typed, or none of them", async () => {
  const saved: Question<"shop.set_prices">["changes"][] = [];
  answerStaff<"shop.price_list" | "shop.set_prices">((request) => {
    if (request.call === "shop.set_prices") {
      saved.push(request.input.changes);
      return Response.json({ ok: null });
    }
    const variants = sizes.map((name) => ({ variant: name, name, price: pounds(2000) }));
    return Response.json({
      ok: [{ product: "kite", from: pounds(2000), to: pounds(2000), variants }],
    });
  });
  const router = createRouter({
    routeTree: createRootRoute({ component: PriceList }),
    history: createMemoryHistory(),
  });
  // SAFETY: Studio registers its own router, and this page only needs one that can block leaving.
  renderOrderDialog(<RouterProvider router={router as never} />, ["payments.read", "prices.edit"]);
  fireEvent.click(await screen.findByRole("button", { name: /Edit prices/u }));
  const first = await screen.findByRole("textbox", { name: /Kite, S/u });
  const paste = (text: string) =>
    fireEvent.paste(first, { clipboardData: { getData: () => text } });
  const shown = () => sizes.map((size) => valueOf(new RegExp(`Kite, ${size}`, "u")));

  for (const wrong of ["£1,250.50\n€20\n30", "1,2,5,0\n20\n30", "12.505\n20\n30", "-1\n20\n30"]) {
    paste(wrong);
    expect(shown()).toEqual(["20.00", "20.00", "20.00"]);
  }
  paste("£1,250.50\n12,50\n1,250\n");
  expect(shown()).toEqual(["1250.50", "12.50", "1250.00"]);
  fireEvent.click(screen.getByRole("button", { name: /Save/u }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.map(({ variant, price }) => [variant, price])).toEqual([
    ["S", { from: pounds(2000), to: pounds(125_050) }],
    ["M", { from: pounds(2000), to: pounds(1250) }],
    ["L", { from: pounds(2000), to: pounds(125_000) }],
  ]);
});

const japan = { id: "japan", currency: "JPY" };
const euros = { id: "france", currency: "EUR" };

/** A price of one size, in a market where it has none yet or in the usual one, where it may cost £20. */
function Price({
  market,
  usual = null,
}: {
  market?: typeof japan | undefined;
  usual?: typeof twenty | null;
}) {
  const pricing = usePricing([{ variant: "S", price: market ? null : usual }], { market });
  return (
    <>
      <AmountInput
        label="Price"
        currency={pricing.currency}
        value={pricing.value("S", "price")}
        {...pricing.inputOf("S", "price")}
        onChange={(next, text) => pricing.type("kite", ["S"], "price", next, text)}
      />
      <p>{pricing.count} unsaved</p>
      <p>{pricing.isWrong ? "Can't save" : "Can save"}</p>
    </>
  );
}
const twenty = pounds(2000);
const typePrice = (value: string) => {
  const input = screen.getByRole("textbox", { name: "Price" });
  act(() => input.focus());
  fireEvent.input(input, { target: { value } });
  act(() => input.blur());
};
/** What somebody sees, and whether that stops them from saving. */
const seen = () => [
  valueOf("Price"),
  screen.queryByText(/Write a/u) !== null,
  screen.queryByText("Can't save") !== null,
];

it("keeps a price in yen out of the market in pounds if the markets load again without Japan", () => {
  const { rerender } = renderOrderDialog(<Price market={japan} />, ["prices.edit"]);
  typePrice("2500");
  expect(valueOf("Price")).toBe("2500");
  expect(screen.getByText("1 unsaved")).toBeTruthy();
  rerender(<Price usual={twenty} />);
  expect(valueOf("Price")).toBe("20.00");
  expect(screen.getByText("0 unsaved")).toBeTruthy();
  rerender(<Price market={japan} />);
  expect(valueOf("Price")).toBe("2500");
  expect(screen.getByText("1 unsaved")).toBeTruthy();
});

it.each(["12.5", "cheap"])(
  "shows %s, which is no price in yen, only in Japan, and again with its mistake",
  (wrong) => {
    const { rerender } = renderOrderDialog(<Price market={japan} />, ["prices.edit"]);
    typePrice(wrong);
    expect(seen()).toEqual([wrong, true, true]);
    // Nobody has a price there either, so only the market tells the two fields apart.
    for (const other of [undefined, euros]) {
      rerender(<Price market={other} />);
      expect(seen()).toEqual(["", false, false]);
    }
    rerender(<Price market={japan} />);
    expect(seen()).toEqual([wrong, true, true]);
  },
);

it("shows a wrong price again when its field comes back, and lets it be emptied", () => {
  function Table({ isOpen }: { isOpen: boolean }) {
    const pricing = usePricing([{ variant: "S", price: twenty }]);
    return (
      <>
        {isOpen && (
          <AmountInput
            label="Price"
            currency={pricing.currency}
            value={pricing.value("S", "price")}
            {...pricing.inputOf("S", "price")}
            onChange={(next, text) => pricing.type("kite", ["S"], "price", next, text)}
          />
        )}
        <p>{pricing.isWrong ? "Can't save" : "Can save"}</p>
      </>
    );
  }
  const { rerender } = renderOrderDialog(<Table isOpen />, ["prices.edit"]);
  typePrice("1,2,5,0");
  rerender(<Table isOpen={false} />);
  rerender(<Table isOpen />);
  expect(seen()).toEqual(["1,2,5,0", true, true]);
  typePrice("");
  expect(seen()).toEqual(["", false, false]);
});

it("saves no price that a rate makes too large, and says so at the rate", async () => {
  const saved: Question<"pricing.set_prices">["changes"][] = [];
  const kite = (variant: string, minor: number) => ({
    variant,
    product: "kite",
    title: "Kite",
    options: { Size: variant },
    isPublished: true,
    price: null,
    usual: pounds(minor),
  });
  answerStaff<"pricing.variants" | "pricing.set_prices">((request) => {
    if (request.call === "pricing.variants")
      return Response.json({
        ok: { items: [kite("S", 1), kite("L", 9_000_000_000_000)], nextCursor: null },
      });
    saved.push(request.input.changes);
    return Response.json({ ok: null });
  });
  const market: Market = {
    id: "france",
    name: "France",
    currency: "EUR",
    revision: 1,
    isOpen: true,
    state: "selling",
    published: 2,
    priced: 0,
    countries: [],
    online: "works",
    cash: false,
  };
  renderOrderDialog(<FillPrices market={market} usual="GBP" onClose={() => {}} />, ["prices.edit"]);
  const rate = await screen.findByRole("textbox", { name: /GBP/u });
  const enter = async (value: string) => {
    fireEvent.input(rate, { target: { value } });
    fireEvent.click(screen.getByRole("radio", { name: /^Exact/u }));
    fireEvent.click(screen.getByRole("button", { name: "Set 2 prices" }));
    await act(async () => {});
  };
  await enter("1000000000.000001");
  expect(screen.getByText(/too large to save/u)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/NaN|undefined/u);
  expect(saved).toEqual([]);

  await enter("1.170001");
  expect(document.body.textContent).toContain("€105,300,090,000.00");
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.map(({ variant, price }) => [variant, price?.to])).toEqual([
    ["S", { $money: [2, "EUR"] }],
    ["L", { $money: [10_530_009_000_000, "EUR"] }],
  ]);
});
