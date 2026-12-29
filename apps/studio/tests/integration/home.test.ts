import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

const refused = () => Response.json({ refused: { code: "condition", message: "Try later." } });

function openHome(items: Answer<"attention.list">, orders: () => Response | Promise<Response>) {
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
        return Response.json({
          ok: { ...site, payments: true, tiles: [{ name: "classes", label: "Classes" }] },
        });
      case "attention.list":
        return Response.json({ ok: items });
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
    [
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
    ],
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
  openHome([], () =>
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
