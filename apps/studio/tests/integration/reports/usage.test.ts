import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const owner: Answer<"staff.me"> = {
  ...member,
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit"],
  canReadUsage: true,
};

const today = Date.UTC(2027, 0, 1);
const day = 86_400_000;
const unavailable = {
  observedAt: null,
  gap: null,
  stale: false,
  coverage: "unavailable",
  estimate: null,
} as const;
const complete = { ...unavailable, coverage: "complete", observedAt: today } as const;
const report: Answer<"staff.usage"> = {
  currency: "USD",
  restoredAt: today + 1000,
  today: { since: today, until: today + 7_200_001, subtotal: null },
  latestCompleted: {
    since: today - day,
    until: today,
    subtotal: {
      kind: "listPriceBeforeAllowances",
      amount: "9.007199254740993",
      partial: true,
      stale: false,
    },
  },
  previousCompleted: { since: today - 2 * day, until: today - day, subtotal: null },
  meters: [
    {
      meter: "search.remote",
      label: "Remote search attempts",
      feature: "search",
      producer: "search",
      unit: "requests",
      aggregation: "total",
      today: {
        ...complete,
        total: 3,
        coverage: "partial",
        stale: true,
        observedAt: today + 2000,
        gap: "rewind",
      },
      latestCompleted: { ...complete, total: 12 },
      previousCompleted: { ...complete, total: 0, observedAt: today - day },
      change: { total: 12, amount: null },
    },
    {
      meter: "files.stored",
      label: "Managed file storage",
      feature: "files",
      producer: "inventory",
      unit: "bytes",
      aggregation: "gauge",
      today: { ...unavailable, current: null, peak: null, byteMilliseconds: null, gap: "rewind" },
      latestCompleted: {
        ...complete,
        current: 100000000,
        peak: 200000000,
        byteMilliseconds: "9007199254740993",
        estimate: {
          kind: "listPriceBeforeAllowances",
          amount: "9.007199254740993",
          coverage: "complete",
          unit: "byteMilliseconds",
          currency: "USD",
          lines: [],
        },
      },
      previousCompleted: { ...unavailable, current: null, peak: null, byteMilliseconds: null },
      change: null,
    },
  ],
};

function open(getMember: () => Answer<"staff.me">, read: () => Response) {
  renderStudio<"staff.me" | "studio.open" | "staff.usage">("usage?days=1", (request) => {
    if (request.call === "staff.me") return Response.json({ ok: getMember() });
    if (request.call === "studio.open") return Response.json({ ok: site });
    if (request.call === "staff.usage" && request.input.days === 1) return read();
    return Response.json({ ok: [] });
  });
}

it("separates today's incomplete count from the completed days and keeps exact storage and estimates", async () => {
  open(
    () => owner,
    () => Response.json({ ok: report }),
  );
  await screen.findByText("Remote search attempts", {}, { timeout: 4000 });
  expect(screen.getByRole("link", { name: "Usage" })).toBeTruthy();
  const page = screen.getByRole("main");
  expect(page.textContent).toContain("3 requests");
  expect(page.textContent).toMatch(/Partial.*Stale.*Restore gap/u);
  expect(page.textContent).toContain("0 requests");
  expect(page.textContent).toContain("+12 requests");
  expect(page.textContent).toContain("9007199254740993");
  expect(page.textContent).toContain("9.007199254740993 USD");
  expect(page.textContent).toContain("Unavailable");
  expect(page.textContent).toContain("No comparison");
});

it("keeps a dated report during an outage and drops it when the owner loses access", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    window.dispatchEvent(new Event("online"));
  });
  let access = true;
  let offline = false;
  open(
    () => (access ? owner : member),
    () => {
      if (!access)
        return Response.json({ refused: { code: "not_allowed", message: "Access changed." } });
      if (offline) return Response.json({ failed: "Temporarily unavailable." });
      return Response.json({ ok: report });
    },
  );
  await screen.findByText("Remote search attempts", {}, { timeout: 4000 });
  offline = true;
  window.dispatchEvent(new Event("offline"));
  const refresh = screen.getByRole("button", { name: "Refresh" });
  fireEvent.click(refresh);
  const notice = await within(screen.getByRole("main")).findByRole("alert");
  expect(notice.textContent).toMatch(/still see the data from/u);
  expect(screen.getByText("Remote search attempts")).toBeTruthy();
  access = false;
  fireEvent.click(refresh);
  await screen.findByText("This page isn't here");
  expect(screen.queryByText("Remote search attempts")).toBeNull();
  expect(screen.queryByRole("link", { name: "Usage" })).toBeNull();
});

it("hides the menu and direct route when an owner has no standalone report", async () => {
  open(
    () => ({ ...member, role: owner.role, permissions: owner.permissions }),
    () => Response.json({ ok: report }),
  );
  await screen.findByText("This page isn't here");
  expect(screen.queryByRole("link", { name: "Usage" })).toBeNull();
  expect(screen.queryByText("Remote search attempts")).toBeNull();
});
