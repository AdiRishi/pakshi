// @vitest-environment jsdom
import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";
import type { ListedOrder } from "../../src/shop/data.ts";

const member: Answer<"staff.me"> = {
  id: "mira",
  name: "Mira",
  email: "mira@example.test",
  role: { id: "dispatch", label: "Dispatch" },
  permissions: ["orders.read", "orders.fulfil"],
  getsEmails: false,
  language: "en",
  hasAuthenticator: true,
  isDeveloper: false,
  isLooking: false,
  mustConnect: false,
  needsAuthenticator: false,
};
const shop: Answer<"studio.open"> = {
  name: "Tea shop",
  address: "https://tea.example.test",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  collections: [],
  accounts: null,
  payments: false,
  currencies: [],
  invoices: false,
  webhooks: false,
  tax: null,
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

function sent(number: number, buyer: string): ListedOrder {
  return {
    id: `order-${number}`,
    number: String(number),
    revision: 7,
    status: "sent",
    fulfilment: "sent",
    funding: null,
    buyer: { name: buyer, email: "orders@example.test" },
    at: Date.UTC(2026, 10, 12) + number * 60_000,
    things: [{ title: "Tea", quantity: 1, options: {} }],
    missing: 0,
    waiting: 0,
    comesOn: null,
    hasNotes: false,
    review: null,
    label: null,
    town: "Bath",
    delivery: "Post",
    total: { $money: null },
    isDueAtDoor: false,
    refunded: null,
  };
}

type Operation =
  | "staff.me"
  | "studio.open"
  | "staff.views"
  | "attention.waiting"
  | "money.alerts"
  | "money.providers"
  | "money.payments"
  | "orders.waiting"
  | "orders.list"
  | "orders.mark_delivered";
type StaffRequest = { [Name in Operation]: { call: Name; input: Question<Name> } }[Operation];

beforeAll(async () => {
  Object.assign(navigator, { locks });
  window.scrollTo = () => {};
  await startTranslations();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function dispatch(buyer: string, size = 60, payments = false) {
  const live = Array.from({ length: size }, (_, i) => sent(size - i, buyer));
  const submitted: Question<"orders.mark_delivered">[] = [];
  const during = {
    afterPage: () => {},
    afterDelivery: () => {},
  };
  const answer = ({ call, input }: StaffRequest) => {
    switch (call) {
      case "staff.me":
        return payments
          ? { ...member, permissions: [...member.permissions, "payments.read"] }
          : member;
      case "studio.open":
        return { ...shop, payments };
      case "money.payments":
        return {
          items: [],
          total: 0,
          seen: "none",
          nextCursor: null,
        } satisfies Answer<"money.payments">;
      case "money.alerts":
      case "money.providers":
      case "staff.views":
      case "attention.waiting":
        return [];
      case "orders.waiting":
        return { toSend: 0, toCollect: 0, toDecide: 0 };
      case "orders.list": {
        const start = Number(input.cursor);
        const end = start + (input.limit ?? 50);
        const matches = live.filter(({ id }) => !input.ids || input.ids.includes(id));
        return {
          items: matches.slice(start, end),
          total: input.total ? matches.length : null,
          seen: input.total
            ? matches.map(({ id, revision }) => `${id}:${revision}`).join(",")
            : null,
          nextCursor: end < matches.length ? String(end) : null,
        } satisfies Answer<"orders.list">;
      }
      case "orders.mark_delivered": {
        submitted.push(input);
        const index = live.findIndex(({ id }) => id === input.id);
        const order = live[index];
        if (!order || order.revision !== input.revision) return false;
        live[index] = { ...order, status: "delivered", revision: order.revision + 1 };
        during.afterDelivery();
        return null;
      }
    }
  };
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    const message: StaffRequest = JSON.parse(init.body);
    const result = answer(message);
    if (result === false)
      return Response.json({
        refused: { code: "condition", message: "Review the changed parcel." },
      });
    const response = Response.json({ ok: result });
    if (message.call === "orders.list") during.afterPage();
    return response;
  });

  history.replaceState(null, "", `/studio/orders?list=sent&q=${buyer}`);
  render(createElement(App));
  const page = await screen.findByRole(
    "checkbox",
    { name: "Select all on this page" },
    { timeout: 4000 },
  );
  const selectAll = () => {
    fireEvent.click(page);
    fireEvent.click(screen.getByRole("button", { name: `Select all ${size}` }));
  };
  const mark = (count: number) =>
    fireEvent.click(screen.getByRole("button", { name: `Mark ${count} as delivered` }));
  return { live, submitted, selectAll, mark, during };
}

it.each([
  { change: "order 61 arrives", buyer: "Kai", replace: false },
  { change: "order 61 replaces order 1", buyer: "Zoe", replace: true },
])(
  "asks for fresh review without submitting any orders when $change",
  async ({ buyer, replace }) => {
    const { live, submitted, selectAll, mark } = await dispatch(buyer);
    selectAll();
    live.unshift(sent(61, buyer));
    if (replace) live.pop();
    mark(60);
    await screen.findByText(/review the list/i);
    expect(submitted).toEqual([]);
    expect(screen.queryByRole("button", { name: "Mark 60 as delivered" })).toBeNull();
  },
);

it("asks for review when a parcel off the first page changes but all 60 orders are still sent", async () => {
  const { live, submitted, selectAll, mark } = await dispatch("Anu");
  selectAll();
  live[59] = { ...sent(1, "Anu"), revision: 8 };
  mark(60);
  await screen.findByText(/review the list/i);
  expect(submitted).toEqual([]);
});

it("checks the revision of an individually selected order", async () => {
  const { live, submitted, mark } = await dispatch("Ravi");
  fireEvent.click(screen.getByRole("checkbox", { name: /^Select 60 Ravi/u }));
  live[0] = { ...sent(60, "Ravi"), revision: 8 };
  mark(1);
  await screen.findByText(/review the list/i);
  expect(submitted).toEqual([]);
});

it("records exactly the 60 orders staff selected across two pages", async () => {
  const { submitted, selectAll, mark } = await dispatch("Mira");
  selectAll();
  mark(60);
  await screen.findByText(/60 orders are delivered/u);
  expect(submitted.map(({ id }) => id).sort()).toEqual(
    Array.from({ length: 60 }, (_, i) => `order-${i + 1}`).sort(),
  );
});

it("keeps explicit choices from different pages when a new order arrives", async () => {
  const { live, submitted, mark } = await dispatch("Ash");
  fireEvent.click(screen.getByRole("checkbox", { name: /^Select 60 Ash/u }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /^Select 1 Ash/u }));
  live.unshift(sent(61, "Ash"));
  mark(2);
  await screen.findByText(/2 orders are delivered/u);
  expect(submitted.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: "order-1", revision: 7 },
    { id: "order-60", revision: 7 },
  ]);
});

it("keeps exclusions when a selection spans several requests", async () => {
  const { submitted, selectAll, mark } = await dispatch("Ana", 121);
  selectAll();
  fireEvent.click(screen.getByRole("checkbox", { name: /^Select 121 Ana/u }));
  mark(120);
  await screen.findByText(/120 orders are delivered/u);
  expect(submitted.map(({ id }) => id).sort()).toEqual(
    Array.from({ length: 120 }, (_, i) => `order-${i + 1}`).sort(),
  );
});

it("starts no deliveries if an earlier page changes while Studio checks the rest", async () => {
  const { live, submitted, selectAll, mark, during } = await dispatch("Lou", 121);
  selectAll();
  during.afterPage = () => {
    live[0] = { ...sent(121, "Lou"), revision: 8 };
  };
  mark(121);
  await screen.findByText(/review the list/i);
  expect(submitted).toEqual([]);
});

it("names the changed order and counts only successful deliveries after a conflict during dispatch", async () => {
  const { live, selectAll, mark, during } = await dispatch("Lee");
  selectAll();
  during.afterDelivery = () => {
    live[59] = { ...sent(1, "Lee"), revision: 8 };
  };
  mark(60);
  await screen.findByText(/59 orders are delivered/u);
  await screen.findByText(/1: Review the changed parcel/u);
  expect(live[59]).toMatchObject({ id: "order-1", status: "sent" });
});

it("returns from Payments to the checked order on the second page of a search", async () => {
  const { submitted, mark } = await dispatch("Joel", 60, true);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const row = { name: /^Select 1 Joel/u };
  fireEvent.click(await screen.findByRole("checkbox", row));
  fireEvent.click(screen.getByRole("link", { name: "Payments" }));
  await screen.findByRole("heading", { name: "Payments", level: 1 });
  history.back();
  const checked = await screen.findByRole("checkbox", row);
  expect(checked.ariaChecked).toBe("true");
  mark(1);
  await screen.findByText(/1 order is delivered/u);
  expect(submitted).toEqual([{ id: "order-1", revision: 7 }]);
});

it("moves keyboard focus to the first order on the last page when Next becomes disabled", async () => {
  await dispatch("Remi");
  const next = screen.getByRole("button", { name: "Next" });
  next.focus();
  fireEvent.click(next);
  const first = await screen.findByRole("checkbox", { name: /^Select 10 Remi/u });
  expect(document.activeElement).toBe(first);
});
