import { content, currentOption, defineSite, field, records } from "pakshi";
import { extensionFrom } from "pakshi/extension";
import { expect, it } from "vitest";

import { inHandlers, openSite } from "../support/site-worker.ts";

const basics = { name: "x", timeZone: "Europe/London", languages: ["en-GB"] } as const;

it.each([
  [
    "a path without its slug",
    () => defineSite({ ...basics, data: { talks: content({ path: "/talks/$slug", fields: {} }) } }),
    /slug/u,
  ],
  [
    "a reference in a list to nothing",
    () => {
      const lines = field.list({ fields: { roomId: field.reference({ to: "rooms" }) } });
      return defineSite({ ...basics, data: { menus: records({ fields: { lines } }) } });
    },
    /menus\.lines\.roomId.*rooms/u,
  ],
  [
    "an event with the name of an extension's",
    () => {
      const sold = { sold: {} };
      const parts = { id: "acme-seats", data: {}, needs: [], events: sold, setup: () => ({}) };
      return defineSite({
        ...basics,
        data: {},
        events: { "seats.sold": {} },
        extensions: { seats: extensionFrom(parts) },
      });
    },
    /seats\./u,
  ],
  [
    "a schedule that never comes",
    () =>
      inHandlers(() =>
        defineSite({ ...basics, data: {} }).job("tidy", { cron: "0 0 30 2 *", run: () => {} }),
      ),
    /tidy.*0 0 30 2 \*/u,
  ],
  [
    "two handlers of one event with the same name",
    () =>
      inHandlers(() => {
        const site = defineSite({ ...basics, data: {} });
        for (const run of [() => {}, () => {}])
          site.on("content.published", { name: "Send the news", run });
      }),
    /content\.published.*Send the news/u,
  ],
  [
    "a handler that isn't in src/handlers",
    () =>
      defineSite({ ...basics, data: {} }).on("content.published", { name: "Tell", run: () => {} }),
    /src\/handlers/u,
  ],
])("stops when the site starts, for %s", (_mistake, start, advice) => {
  expect(start).toThrow(advice);
});

it("says how to turn on a feature that is off", () => {
  const site = defineSite({ ...basics, data: {} });
  expect(() => site.payments).toThrow(/payments.*currencies/u);
});

it("matches a saved choice only while it is on offer", () => {
  const venues = ["Hall", "Other"];
  expect(currentOption(venues, "Other")).toBe("Other");
  expect(currentOption(venues, "Pier")).toBeUndefined();
  expect(currentOption(venues, null)).toBeUndefined();
});

it("only declares audience metadata when the site registers a selector", async () => {
  const site = defineSite({ ...basics, data: {} });
  expect((await openSite(site).readDefinition()).handlers).not.toHaveProperty("audiences");
  inHandlers(() => {
    site.audience("team", {
      label: "Team",
      needs: "people.read",
      recipients: ({ staff }) => [{ email: staff.email }],
    });
  });
  const worker = openSite(site);
  expect((await worker.readDefinition()).handlers.audiences).toEqual([
    { name: "team", label: "Team", needs: ["people.read"], kind: "custom", input: {} },
  ]);
  expect(await worker.handle("audience:team", {})).toMatchObject({ isUnknown: true });
});
