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

it("keeps a price in yen out of the market in pounds if the markets load again without Japan", async () => {
  const rows = [{ variant: "S", price: pounds(2000) }];
  const japan = { id: "japan", currency: "JPY" };
  function Price({ market }: { market?: typeof japan }) {
    const pricing = usePricing(market ? [{ variant: "S", price: null }] : rows, { market });
    return (
      <>
        <AmountInput
          label="Price"
          currency={pricing.currency}
          value={pricing.value("S", "price")}
          onChange={(next) => pricing.type("kite", ["S"], "price", next)}
        />
        <p>{pricing.count} unsaved</p>
      </>
    );
  }
  const { rerender } = renderOrderDialog(<Price market={japan} />, ["prices.edit"]);
  act(() => {
    fireEvent.input(screen.getByRole("textbox", { name: "Price" }), { target: { value: "2500" } });
  });
  expect(valueOf("Price")).toBe("2500");
  expect(screen.getByText("1 unsaved")).toBeTruthy();
  rerender(<Price />);
  expect(valueOf("Price")).toBe("20.00");
  expect(screen.getByText("0 unsaved")).toBeTruthy();
});
