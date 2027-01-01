import { expect, it } from "vitest";

import { listing, openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("reads configured and saved columns outside the draft summary window under the reader's permissions", async () => {
  const text = { kind: "text" } as const;
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { desk: { label: "Desk", can: ["events.read"] } },
      collections: {
        events: {
          made: "content",
          fields: {
            title: text,
            host: text,
            city: text,
            room: text,
            contact: text,
            phone: text,
            day: { kind: "date" },
            fee: { kind: "money", currency: "GBP" },
            seats: { kind: "number" },
            notes: { kind: "text", multiline: true },
          },
          views: [{ table: ["day", "fee"] }],
        },
      },
    }),
  );
  const owner = await openAsOwner();
  const desk = await openAsColleague(owner, "Mira", "desk");
  const fee = { $money: [1200, "GBP"] };
  await owner.call("content.save_draft", {
    collection: "events",
    id: "tea",
    language: "en",
    revision: null,
    seo: null,
    values: {
      title: "Tea",
      host: "Asha",
      city: "London",
      room: "Garden",
      contact: "Mira",
      phone: "123",
      day: "2027-05-06",
      fee,
      seats: 24,
      notes: "Bring mugs.",
    },
  });
  const page = { ...listing, collection: "events", show: "all", language: "en" } as const;
  const { items } = await owner.call("content.list", page);
  expect(items[0]?.values).toMatchObject({ day: "2027-05-06", fee });
  expect(items[0]?.values).not.toHaveProperty("seats");
  const saved = await desk.call("content.list", {
    ...page,
    columns: ["seats", "gone", "notes", "fee"],
  });
  expect(saved.items[0]?.values).toMatchObject({ seats: 24, fee: { $money: null } });
  expect(saved.items[0]?.values).not.toHaveProperty("notes");
});
