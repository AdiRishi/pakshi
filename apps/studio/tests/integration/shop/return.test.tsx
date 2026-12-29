import { wireMoney } from "@repo/definition/wire";
import { english, UiProvider } from "@repo/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { loadPlaceForm, type Answer } from "../../../src/api.ts";
import { MeProvider } from "../../../src/shell/me.ts";
import { SiteProvider } from "../../../src/shell/site.ts";
import { Cancel } from "../../../src/shop/orders/cancel.tsx";
import { Return } from "../../../src/shop/orders/return.tsx";
import { answerStaff, member, site, type StaffRequest } from "../studio.tsx";

type Change = StaffRequest<"orders.take_back" | "orders.take_back_and_refund">;

function showOrderAction(
  action: "leave out" | "cancel",
  balance: number,
  { canRefund = true, wasByHand = false } = {},
) {
  const permissions: typeof member.permissions = canRefund
    ? ["orders.edit", "orders.read", "payments.read", "payments.refund"]
    : ["orders.edit", "orders.read", "payments.read"];
  const saved = Promise.withResolvers<Change>();
  const coat = wireMoney(7800, "GBP");
  const quote = {
    left: wireMoney(balance, "GBP"),
    byHandAt: null,
    wasByHand,
  } satisfies Answer<"orders.prepare_cancel">;
  type Read = "orders.prepare_cancel" | "orders.price_of" | "money.prepare_refund";
  answerStaff<Change["call"] | Read>((request) => {
    switch (request.call) {
      case "orders.prepare_cancel":
        return Response.json({ ok: quote });
      case "money.prepare_refund":
        return Response.json({
          ok: {
            ...quote,
            wasByHand: false,
            left: wireMoney(balance ? 1800 : 0, "GBP"),
            cancels: null,
            given: null,
            seen: "upgrade",
          } satisfies Answer<"money.prepare_refund">,
        });
      case "orders.price_of":
        return Response.json({ ok: coat });
      case "orders.take_back":
      case "orders.take_back_and_refund":
        saved.resolve(request);
        return Response.json({ ok: null });
    }
  });
  const line = {
    id: "coat",
    product: "field-coat",
    variant: "coat-s",
    title: "Field coat",
    options: { Size: "S" },
    sku: null,
    image: null,
    note: null,
    quantity: 1,
    toSend: 1,
    missing: 0,
    waiting: 0,
    comesOn: null,
    stranded: 0,
    withBuyer: 0,
    returned: 0,
    cancelled: 0,
    price: coat,
    total: coat,
  };
  const order = {
    id: "1001",
    number: "1001",
    buyer: { name: "Asha", email: "asha@example.test" },
    status: "part_sent",
    canLeaveOut: "all",
    canRefundUnsent: true,
    payment: "upgrade",
    lines: [line],
    payBy: "online",
    isReleased: true,
  } as const;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <UiProvider
        language="en-GB"
        timeZone={site.timeZone}
        texts={english}
        explain={(error) => error.message}
        loadPlaceForm={loadPlaceForm}
      >
        <SiteProvider value={site}>
          <MeProvider value={{ ...member, permissions }}>
            {action === "cancel" ? (
              <Cancel order={order} onClose={() => {}} />
            ) : (
              <Return from="shelf" order={order} onClose={() => {}} />
            )}
          </MeProvider>
        </SiteProvider>
      </UiProvider>
    </QueryClientProvider>,
  );
  return { saved: saved.promise };
}

it("offers the full coat price even when the latest payment was only an £18 upgrade", async () => {
  const { saved } = showOrderAction("leave out", 13800);
  const refund = await screen.findByRole("button", { name: "Refund £78.00" });
  screen.getByText(/£60\.00 stays with you/u);
  fireEvent.click(refund);
  expect(await saved).toMatchObject({
    call: "orders.take_back_and_refund",
    input: {
      id: "1001",
      amount: { $money: [7800, "GBP"] },
      things: [{ line: "coat", quantity: 1 }],
    },
  });
});

it("points staff to manual refund tasks when a bank transfer covered only the deposit", async () => {
  showOrderAction("leave out", 13800, { wasByHand: true });
  await screen.findByRole("button", { name: "Refund £78.00" });
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toMatch(/Refunds.*Refund by hand/u);
  expect(dialog.textContent).not.toContain("give the money back yourself");
});

it("allows a stock-only return when the full payment has already gone back", async () => {
  const { saved } = showOrderAction("leave out", 0);
  await screen.findByRole("radio", { name: "No refund", checked: true });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await saved).toMatchObject({
    call: "orders.take_back",
    input: { things: [{ line: "coat", restock: true }] },
  });
});

it("tells a clerk without refund rights that saving will leave the payment alone", async () => {
  const { saved } = showOrderAction("leave out", 13800, { canRefund: false });
  await screen.findByText("No money goes back.");
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await saved).call).toBe("orders.take_back");
});

it("asks staff to check each payment before sending money for a mixed cancellation", async () => {
  showOrderAction("cancel", 13800, { wasByHand: true });
  await screen.findByRole("button", { name: "Refund and cancel" });
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain("£138.00 goes back to Asha.");
  expect(dialog.textContent).toMatch(/each payment.*Waits for you/u);
  expect(dialog.textContent).not.toContain("give the money back yourself");
});
