import { pageAgent } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Question } from "../../../src/api.ts";
import { ChangeBuyer } from "../../../src/shop/orders/change-buyer.tsx";
import { answerStaff } from "../studio.tsx";
import { renderOrderDialog } from "./dialog.tsx";

const order = {
  id: "1001",
  revision: 5,
  buyer: { name: "Asha Verma", email: "asha@home.example" },
  phone: null,
  recipient: null,
  canChangeBeforeBalance: false,
  address: {
    country: "GB",
    line1: "1 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
    lines: ["Asha Verma", "1 Mill Street", "Leeds", "LS1 1AA"],
  },
};

it("corrects the parcel recipient while the balance is open and keeps the buyer on the receipt", async () => {
  const saved = Promise.withResolvers<Question<"orders.change_buyer">>();
  answerStaff<"orders.change_buyer">(({ input }) => {
    saved.resolve(input);
    return Response.json({ ok: null });
  });
  const deposit = {
    ...order,
    recipient: "Sam Green",
    canChangeBeforeBalance: true,
    address: { ...order.address, lines: ["Sam Green", "1 Mill Street", "Leeds", "LS1 1AA"] },
  };
  renderOrderDialog(<ChangeBuyer order={deposit} onClose={() => {}} />, [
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
    revision: 5,
    name: "Asha Verma",
    email: "asha@home.example",
    recipient: "Jane Bell",
  });
});

it("keeps the draft after a refused save and reapplies only the edited parts to the latest address", async () => {
  const saved = Promise.withResolvers<Question<"orders.change_buyer">>();
  answerStaff<"orders.change_buyer">(({ input }) => {
    if (input.revision !== 6)
      return Response.json({ refused: { code: "condition", message: "The order changed." } });
    saved.resolve(input);
    return Response.json({ ok: null });
  });
  const { rerender } = renderOrderDialog(<ChangeBuyer order={order} onClose={() => {}} />, [
    "orders.read",
    "orders.edit",
  ]);
  const name = await screen.findByRole("textbox", { name: "Buyer name" });
  fireEvent.input(name, { target: { value: "Asha V." } });
  const flat = await screen.findByRole("textbox", { name: /Flat|Apartment/u });
  fireEvent.input(flat, { target: { value: "Flat 3" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("The order changed.");

  const latest = {
    ...order,
    revision: 6,
    address: {
      ...order.address,
      line1: "2 Mill Street",
      lines: ["Asha Verma", "2 Mill Street", "Leeds", "LS1 1AA"],
    },
  };
  rerender(<ChangeBuyer order={latest} onClose={() => {}} />);
  expect(screen.getByRole("textbox", { name: "Buyer name" })).toHaveProperty("value", "Asha V.");
  screen.getByText(/2 Mill Street/u);
  screen.getByDisplayValue("1 Mill Street");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reapply my edits" }));
  screen.getByDisplayValue("2 Mill Street");
  screen.getByDisplayValue("Flat 3");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await saved.promise).toMatchObject({
    revision: 6,
    name: "Asha V.",
    address: { line1: "2 Mill Street", line2: "Flat 3" },
  });
});

it("requires review when a pickup order refreshes while staff type", async () => {
  const saved = Promise.withResolvers<Question<"orders.change_buyer">>();
  answerStaff<"orders.change_buyer">(({ input }) => {
    saved.resolve(input);
    return Response.json({ ok: null });
  });
  const pickup = { ...order, address: null };
  const { rerender } = renderOrderDialog(<ChangeBuyer order={pickup} onClose={() => {}} />, [
    "orders.read",
    "orders.edit",
  ]);
  const phone = await screen.findByRole("textbox", { name: "Phone" });
  fireEvent.input(phone, { target: { value: "07700 900123" } });
  const latest = { ...pickup, revision: 6, phone: "07700 900456" };
  rerender(<ChangeBuyer order={latest} onClose={() => {}} />);
  screen.getByText(/07700 900456/u);
  screen.getByDisplayValue("07700 900123");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reapply my edits" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await saved.promise).toMatchObject({ revision: 6, phone: "07700 900123", address: null });
});
