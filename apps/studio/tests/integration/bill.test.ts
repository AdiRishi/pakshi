import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Question } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

it("keeps the number on a bill when its currency changes, and asks again for one that yen can't say", async () => {
  const bills: Question<"money.ask">[] = [];
  renderStudio<"staff.me" | "studio.open" | "money.providers" | "money.payments" | "money.ask">(
    "payments?asks=true",
    ({ call, input }) => {
      switch (call) {
        case "staff.me":
          return Response.json({
            ok: { ...member, permissions: ["payments.read", "payments.record"] },
          });
        case "studio.open":
          return Response.json({ ok: { ...site, payments: true, currencies: ["GBP", "JPY"] } });
        case "money.providers":
          return Response.json({
            ok: [
              {
                id: "test",
                title: "Test",
                state: "ready",
                currencies: ["GBP", "JPY"],
                untaken: [],
                missing: [],
              },
            ],
          });
        case "money.payments":
          return Response.json({ ok: { items: [], nextCursor: null, total: 0 } });
        case "money.ask":
          bills.push(input);
          return Response.json({ ok: { id: "bill" } });
        default:
          return Response.json({ ok: [] });
      }
    },
  );
  const type = (label: RegExp, value: string) => {
    const field = screen.getByRole("textbox", { name: label });
    fireEvent.input(field, { target: { value } });
    fireEvent.blur(field);
  };
  const choose = async (currency: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: "Currency" }));
    fireEvent.click(await screen.findByRole("option", { name: currency }));
  };
  const amount = () => screen.getByRole<HTMLInputElement>("textbox", { name: /^Amount/u }).value;
  await screen.findByRole("dialog", {}, { timeout: 4000 });
  type(/^Amount/u, "25.99");
  await choose("JPY");
  await waitFor(() => expect(amount()).toBe(""));
  await choose("GBP");
  type(/^Amount/u, "25");
  await choose("JPY");
  await waitFor(() => expect(amount()).toMatch(/¥25$/u));

  type(/^What/u, "Summer course");
  type(/email/iu, "asha@home.example");
  fireEvent.click(screen.getByRole("button", { name: /^Ask for it/u }));
  await waitFor(() => expect(bills).toHaveLength(1));
  expect(bills[0]?.amount).toEqual({ $money: [25, "JPY"] });
});
