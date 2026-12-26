import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const pounds = (minor: number) => ({ $money: [minor, "GBP"] });
const hidden = { $money: null };
const money = { kind: "money", currency: "GBP" } as const;

it("refuses every amount from staff who see none, and carries those along that they copy", async () => {
  await openSite(
    siteOf({
      languages: ["en", "fr"],
      payments: { currencies: { GBP: "stripe" } },
      roles: { helper: { label: "Helper", can: ["places.edit", "shows.edit"] } },
      collections: {
        places: {
          made: "records",
          fields: {
            name: { kind: "text" },
            paid: { ...money, optional: true },
            fee: { ...money, default: { $money: [1700, "GBP"] } },
          },
        },
        shows: {
          made: "content",
          fields: {
            story: {
              kind: "richText",
              translated: true,
              blocks: { ticket: { name: { kind: "text" }, cost: money } },
            },
          },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const hal = await openAsColleague(olga, "Hal", "helper");
  const notAllowed = { code: "not_allowed" };

  const place = { collection: "places", id: "asha" };
  await olga.call("records.create", { ...place, values: { name: "Asha", paid: pounds(4200) } });
  const { version } = (await hal.call("records.open", place)).record;
  // The right one is refused like any other, or whoever tries them all would find it.
  for (const guess of [4100, 4200])
    await expect(
      hal.call("records.change", { ...place, version, values: { paid: pounds(guess) } }),
    ).rejects.toMatchObject(notAllowed);

  // Studio starts a new record with the defaults, and an amount among them is hidden too.
  const added = { collection: "places", id: "kiri" };
  await hal.call("records.create", { ...added, values: { name: "Kiri", paid: null, fee: hidden } });
  expect((await olga.call("records.open", added)).record.values).toMatchObject({
    paid: null,
    fee: pounds(1700),
  });

  const show = { collection: "shows", id: "hamlet" };
  const story = (id: string, cost: Json) => {
    const attrs = { id, block: "ticket", values: { name: "Stalls", cost } };
    return { $text: { document: { type: "doc", content: [{ type: "block", attrs }] }, plain: "" } };
  };
  const { revision } = await olga.call("content.save_draft", {
    ...show,
    language: "en",
    values: { story: story("b", pounds(2500)) },
    seo: null,
    revision: null,
  });
  const inFrench = (copied: Json) =>
    hal.call("content.save_draft", {
      ...show,
      language: "fr",
      values: { story: copied },
      seo: null,
      revision,
    });
  // An amount that nobody can find for them is never lost without a word.
  await expect(inFrench(story("elsewhere", hidden))).rejects.toMatchObject(notAllowed);
  await inFrench(story("b", hidden));
  const { languages } = await olga.call("content.open", show);
  expect(languages.find(({ language }) => language === "fr")?.values).toMatchObject({
    story: story("b", pounds(2500)),
  });
});
