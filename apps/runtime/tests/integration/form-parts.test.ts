import { expect, it } from "vitest";

import { onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("reads a group and an address from inputs that are called after their parts", async () => {
  await openSite(
    siteOf({
      collections: {
        repairs: {
          made: "form",
          fields: {
            item: {
              kind: "group",
              fields: {
                what: { kind: "text" },
                bought: { kind: "date", optional: true },
                about: { kind: "text", private: true, optional: true },
              },
            },
            sendTo: { kind: "address" },
            home: { kind: "address", optional: true },
            helper: {
              kind: "group",
              optional: true,
              fields: {
                name: { kind: "text" },
                hasKey: { kind: "boolean" },
                days: { kind: "select", options: ["Monday", "Friday"], many: true, optional: true },
                office: { kind: "group", fields: { floor: { kind: "text" } } },
              },
            },
          },
        },
      },
    }),
  );
  const send = (inputs: { [name: string]: string }) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(inputs)) body.set(name, value);
    body.set("pakshi.waited", "60000");
    const headers = { Accept: "application/json" };
    return onSite("/pakshi/forms/repairs", { method: "POST", body, headers });
  };
  const address = {
    "sendTo.line1": "12 MG Road",
    "sendTo.city": "Bengaluru",
    "sendTo.country": "IN",
  };
  const refused = await send({ ...address, "sendTo.postcode": "56" });
  expect(await refused.json()).toMatchObject({
    errors: {
      "item.what": "Please fill this in.",
      "sendTo.postcode": expect.stringContaining("Check this again."),
    },
  });

  // The form of a shop in one country has chosen it already, and the visitor left the rest empty.
  await send({
    ...address,
    "sendTo.postcode": "560 001",
    "item.what": "Rain jacket",
    "item.about": "A present from Chennai",
    "home.country": "IN",
    "helper.name": " ",
  });
  const olga = await openAsOwner();
  const find = (search: string) =>
    olga.call("records.list", {
      collection: "repairs",
      show: "all",
      search,
      where: {},
      orderBy: [],
      limit: 10,
      cursor: null,
    });
  // By its town, and by what is in a group.
  const { items } = await find("bengaluru jacket");
  expect((await find("Chennai")).items).toEqual([]);
  const { record } = await olga.call("records.open", {
    collection: "repairs",
    id: items[0]?.id ?? "",
  });
  expect(record.values).toMatchObject({
    item: { what: "Rain jacket", bought: null },
    home: null,
    helper: null,
    sendTo: { region: "KA", lines: ["12 MG Road", "Bengaluru 560001", "Karnataka", "India"] },
  });
});
