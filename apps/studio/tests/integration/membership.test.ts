import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

const april = Date.parse("2027-04-10T08:00:00Z");
const may = Date.parse("2027-05-10T08:00:00Z");
const club: Answer<"money.membership"> = {
  id: "club",
  title: "The club",
  amount: { $money: [1200, "GBP"] },
  every: "month",
  parts: null,
  state: "active",
  buyer: { name: "Asha", email: "asha@example.test" },
  at: april,
  paidUntil: april,
  renewal: "provider",
  provider: "Pretend",
  next: { what: "collect", at: april, by: "provider" },
  access: { state: "open", until: Date.parse("2027-04-17T08:00:00Z"), unlessPaid: true },
  isTest: false,
  accountId: "asha",
  card: "Pretend 4242",
  consent: null,
  record: null,
  madeRecord: false,
  opens: { videos: ["all"] },
  canPause: false,
  replacedBy: null,
  mismatches: [],
  payments: [],
  alerts: [],
  story: [],
};

const disputed: Answer<"money.membership"> = {
  ...club,
  next: { what: "find_out", at: null, by: "pakshi" },
  access: { state: "open", until: may, unlessPaid: true },
  mismatches: [
    {
      schedule: "series-club",
      invoice: { reference: "in_april", url: "https://bank.example/invoices/in_april" },
      reference: "payment-april",
      paidAt: april,
      expected: { amount: club.amount, from: april, until: may },
      collected: { amount: { $money: [1800, "GBP"] }, from: april, until: may },
      solvedAt: null,
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
});

async function endMembership(plan: Answer<"money.membership">, now: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(now) });
  let stop: Question<"money.stop"> | undefined;
  renderStudio<"studio.open" | "staff.me" | "money.membership" | "money.stop" | "entries.titles">(
    "payments/memberships/club",
    ({ call, input }) => {
      switch (call) {
        case "studio.open":
          return Response.json({ ok: { ...site, shop: null, payments: true } });
        case "staff.me":
          return Response.json({
            ok: { ...member, permissions: ["payments.read", "payments.record"] },
          });
        case "money.membership":
          return Response.json({ ok: plan });
        case "entries.titles":
          return Response.json({ ok: [{ ...plan.record, title: "Asha's place" }] });
        case "money.stop":
          stop = input;
          return Response.json({ ok: null });
        default:
          return Response.json({ ok: [] });
      }
    },
  );
  fireEvent.click(await screen.findByRole("button", { name: "End it…" }, { timeout: 4000 }));
  const dialog = await screen.findByRole("dialog", { name: "End “The club”?" });
  return {
    dialog,
    confirm: async (button: string, message: RegExp) => {
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
      await screen.findAllByText(message);
      return stop;
    },
  };
}

it("ends the subscription after access closed and leaves provider confirmation pending", async () => {
  const { dialog, confirm } = await endMembership(
    { ...disputed, access: { state: "closed", until: may, unlessPaid: false } },
    "2027-05-12T08:00:00Z",
  );
  expect(dialog.textContent).toContain("Access ended on 10 May 2027.");
  expect(dialog.textContent).not.toMatch(/10 Apr|lose it|keep it/u);
  expect(dialog.textContent).toContain("Pretend has to confirm");
  expect(
    await confirm(
      "End subscription",
      /The subscription has ended in Pakshi\. Pretend still has to confirm/u,
    ),
  ).toEqual({
    membership: "club",
    now: true,
  });
});

it("warns about deleting a booking even after access has closed", async () => {
  const { dialog } = await endMembership(
    {
      ...disputed,
      access: { state: "closed", until: may, unlessPaid: false },
      record: { collection: "bookings", id: "place" },
      madeRecord: true,
    },
    "2027-05-12T08:00:00Z",
  );
  await within(dialog).findByText(/“Asha's place” in bookings is deleted/u);
  expect(dialog.textContent).not.toContain("lose it");
});

it("warns that ending a disputed subscription cuts off access while it is open", async () => {
  const { dialog } = await endMembership(disputed, "2027-04-12T08:00:00Z");
  expect(dialog.textContent).not.toContain("10 Apr");
  expect(dialog.textContent).toContain("They lose it at once.");
});

it("keeps the paid period by default and warns about deleting a booking if ended now", async () => {
  const { dialog, confirm } = await endMembership(
    { ...club, record: { collection: "bookings", id: "place" }, madeRecord: true },
    "2027-04-01T08:00:00Z",
  );
  expect(dialog.textContent).toContain("10 Apr");
  await within(dialog).findByText(/“Asha's place” in bookings is deleted/u);
  expect(await confirm("End it", /Pretend is asked to stop\. It ends: .*10 Apr/u)).toEqual({
    membership: "club",
    now: false,
  });
});
