import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { AmountInput, type Amount } from "../../src/money/amount-input.tsx";
import { SiteProvider } from "../../src/shell/site.ts";
import { site } from "./studio.tsx";

it("keeps all three decimal places when editing a dinar price in English in Germany", () => {
  let price: Amount = { $money: [1250, "KWD"] };
  render(
    <SiteProvider value={{ ...site, languages: ["en-DE"] }}>
      <AmountInput
        label="Price"
        currency="KWD"
        target="kettle"
        value={price}
        onChange={(amount) => {
          price = amount;
        }}
      />
    </SiteProvider>,
  );
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price" });
  fireEvent.input(input, { target: { value: input.value.replace("1", "2") } });
  expect(price).toEqual({ $money: [2250, "KWD"] });
});
