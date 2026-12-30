import { pageAgent } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Question } from "../../../src/api.ts";
import { ChangeBuyer } from "../../../src/shop/orders/change-buyer.tsx";
import { answerStaff } from "../studio.tsx";
import { renderOrderDialog } from "./dialog.tsx";

it("corrects the parcel recipient while the balance is open and keeps the buyer on the receipt", async () => {
  const saved = Promise.withResolvers<Question<"orders.change_buyer">>();
  answerStaff<"orders.change_buyer">(({ input }) => {
    saved.resolve(input);
    return Response.json({ ok: null });
  });
  const order = {
    id: "1001",
    buyer: { name: "Asha Verma", email: "asha@home.example" },
    phone: null,
    recipient: "Sam Green",
    canChangeBeforeBalance: true,
    address: {
      country: "GB",
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      lines: ["Sam Green", "1 Mill Street", "Leeds", "LS1 1AA"],
    },
  };
  renderOrderDialog(<ChangeBuyer order={order} isOpen onOpenChange={() => {}} />, [
    "orders.read",
    "orders.edit",
  ]);
  const recipient = await screen.findByRole("textbox", { name: "Recipient name" });
  expect(recipient).toHaveProperty("value", "Sam Green");
  const buyer = screen.getByRole("textbox", { name: "Buyer name" });
  expect(buyer).toHaveProperty("value", "Asha Verma");
  expect(buyer).toHaveProperty("readOnly", true);
  const edit = await pageAgent().act({
    steps: [{ ref: "Recipient name", action: "setValue", args: ["Jane Bell"] }],
  });
  expect(edit.ok).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await saved.promise).toMatchObject({
    id: "1001",
    name: "Asha Verma",
    email: "asha@home.example",
    recipient: "Jane Bell",
  });
});
