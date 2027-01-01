import { fireEvent, screen, within } from "@testing-library/react";
import { assert, expect, it } from "vitest";

import type { Answer } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

const refused = () => Response.json({ refused: { code: "condition", message: "Try later." } });

const listing = (items: Answer<"attention.list">) => () => Response.json({ ok: items });

function openHome(
  attention: () => Response,
  orders: () => Response | Promise<Response>,
  shownSite = { ...site, payments: true, tiles: [{ name: "classes", label: "Classes" }] },
) {
  renderStudio("", ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({
          ok: {
            ...member,
            permissions: ["orders.read", "orders.fulfil", "settings.edit", "payments.read"],
          },
        });
      case "studio.open":
        return Response.json({ ok: shownSite });
      case "attention.list":
        return attention();
      case "tiles.run":
        return Response.json({ ok: { value: 17, to: null } });
      case "orders.list":
        return orders();
      case "shop.sales":
      case "shop.deliveries":
        return refused();
      default:
        return Response.json({ ok: [] });
    }
  });
}

it("shows failed work, the oldest order queue first and site figures while orders load", async () => {
  const waiting = { section: "waiting", detail: "", count: 2, by: null } as const;
  const orders = Promise.withResolvers<Response>();
  openHome(
    listing([
      {
        ...waiting,
        title: "Orders to send",
        at: Date.parse("2026-12-02"),
        opens: { place: "orders", show: "to_send" },
      },
      {
        ...waiting,
        title: "Orders to collect",
        at: Date.parse("2026-12-01"),
        opens: { place: "orders", show: "to_collect" },
      },
      {
        section: "problem",
        title: "Receipt not sent",
        detail: "",
        count: 1,
        at: null,
        by: null,
        opens: null,
        failedJobs: { ids: ["receipt"], canRunAgain: true, request: null },
      },
    ]),
    () => orders.promise,
  );
  const queue = await screen.findByRole("list", { name: "Waiting for you" }, { timeout: 4000 });
  expect(
    within(queue)
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual(["Orders to collect", "Orders to send"]);
  expect(screen.getByRole("heading", { name: "Receipt not sent" })).toBeTruthy();
  expect(await screen.findByText("17")).toBeTruthy();
});

it("recovers shop setup after a failed order check and distinguishes unavailable delivery from missing payment", async () => {
  let unavailable = true;
  openHome(listing([]), () =>
    unavailable
      ? refused()
      : Response.json({
          ok: {
            items: [],
            nextCursor: null,
            total: null,
            seen: null,
          } satisfies Answer<"orders.list">,
        }),
  );
  await screen.findByText(/couldn't check for orders/u, {}, { timeout: 4000 });
  const retry = screen.getByRole("button", { name: "Try again" });
  unavailable = false;
  fireEvent.click(retry);
  const setup = await screen.findByRole("list", { name: "Until you can sell" });
  const [delivery, payment] = within(setup).getAllByRole("listitem");
  expect(await within(setup).findByText("Unavailable")).toBeTruthy();
  expect(delivery?.textContent).toMatch(/reach your buyers.*Unavailable/u);
  expect(payment?.textContent).toMatch(/how people pay.*To do/u);
});

it("doesn't claim that nothing waits when the last check failed", async () => {
  let answer = listing([]);
  openHome(
    () => answer(),
    () => Response.json({ ok: { items: [{ id: "1042" }], nextCursor: null } }),
  );
  await screen.findByText("Nothing is waiting for you", {}, { timeout: 4000 });
  answer = () => Response.json({ refused: { code: "condition", message: "Pakshi is busy." } });
  fireEvent(document, new Event("visibilitychange", { bubbles: true }));
  const warning = await screen.findByText("Pakshi is busy.");
  expect(screen.queryByText("Nothing is waiting for you")).toBeNull();

  answer = listing([
    {
      section: "waiting",
      title: "Orders to send",
      detail: "",
      count: 1,
      at: null,
      by: null,
      opens: { place: "orders", show: "to_send" },
    },
  ]);
  const alert = warning.closest<HTMLElement>("[role=alert]");
  assert.isNotNull(alert);
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("link", { name: /Orders to send/u })).toBeTruthy();
  expect(warning.isConnected).toBe(false);
});

it("doesn't say where to begin when the last check failed", async () => {
  let answer = listing([]);
  openHome(() => answer(), refused, { ...site, shop: null, payments: true, tiles: [] });
  await screen.findByText("Where to begin", {}, { timeout: 4000 });
  answer = refused;
  fireEvent(document, new Event("visibilitychange", { bubbles: true }));
  await screen.findByText("Try later.");
  expect(screen.queryByText("Where to begin")).toBeNull();

  answer = listing([]);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Where to begin")).toBeTruthy();
});
