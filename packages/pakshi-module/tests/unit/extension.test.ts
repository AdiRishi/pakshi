import { defineExtension } from "@pakshi/module";
import { defineSite, field, records } from "pakshi";
import { expect, it } from "vitest";

import { kiln } from "../support/kiln.ts";

it.each(["order.paid", "product.published", "stock.changed", "account.joined"] as const)(
  "directs an extension listening for %s to the site's handler",
  (event) => {
    const dispatch = defineExtension({
      id: "kiln-dispatch",
      needs: ["shop", "payments", "accounts"],
      data: { slips: records({ fields: { productId: field.reference({ to: "shop/products" }) } }) },
      setup(own) {
        // @ts-expect-error Only the site receives this event.
        own.on(event, { name: "Prepare dispatch", run() {} });
        return {};
      },
    });

    expect(() =>
      defineSite({
        ...kiln,
        accounts: { join: "anyone" },
        extensions: { dispatch: dispatch({}) },
      }),
    ).toThrow(`site.on("${event}"`);
  },
);

function installDispatchListeningFor(event: string) {
  const dispatch = defineExtension({
    id: "kiln-dispatch",
    needs: ["shop", "payments"],
    data: {},
    events: { ready: { orderId: field.text() } },
    setup(own) {
      // @ts-expect-error An unchecked extension can try to register any name.
      own.on(event, { name: "Print the slip", run() {} });
      return {};
    },
  });
  return defineSite({ ...kiln, extensions: { dispatch: dispatch({}) } });
}

it("names the site's key when an extension tries to hear its own event", () => {
  expect(() => installDispatchListeningFor("ready")).toThrow('site.on("dispatch.ready"');
});

it.each(["payment.payed", "order.piad", "account.created"])(
  "does not suggest a site handler for an unavailable event like %s",
  (event) => {
    const install = () => installDispatchListeningFor(event);
    expect(install).toThrow(event);
    expect(install).not.toThrow("site.on(");
  },
);
