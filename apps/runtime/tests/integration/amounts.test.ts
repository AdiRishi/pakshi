import { expect, it } from "vitest";

import {
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
} from "../support/studio.ts";

it("shows no amount of a record to whoever may not see money, by any way", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { helper: { label: "Helper", can: ["places.edit"] } },
      collections: {
        places: {
          made: "records",
          fields: { name: { kind: "text" }, paid: { kind: "money", currency: "GBP" } },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const place = { collection: "places", id: "asha" };
  await olga.call("records.create", {
    ...place,
    values: { name: "Asha", paid: { $money: [4200, "GBP"] } },
  });
  const hal = await openAsColleague(olga, "Hal", "helper");
  const all = { collection: "places", show: "all", ...listing } as const;
  const { record } = await hal.call("records.open", place);
  expect(record.values).toMatchObject({ name: "Asha", paid: { $money: null } });
  const [listed] = (await hal.call("records.list", all)).items;
  expect(listed?.values).toMatchObject({ paid: { $money: null } });
  const notAllowed = { code: "not_allowed" };
  const where = { paid: { gt: { $money: [4000, "GBP"] } } };
  await expect(hal.call("records.list", { ...all, where })).rejects.toMatchObject(notAllowed);
  await expect(
    hal.call("records.list", { ...all, orderBy: [["paid", "asc"]] }),
  ).rejects.toMatchObject(notAllowed);
  const { collection, show, search, orderBy } = all;
  const sheet = await hal.call("records.export", { collection, show, search, orderBy, where: {} });
  // Created and Name are all of it: no column and no cell has the amount.
  expect(sheet.csv).toMatch(/^\uFEFFCreated,Name\r\n[^,\r]+,Asha\r\n$/u);
  const cheaper = { ...place, version: record.version, values: { paid: { $money: [1, "GBP"] } } };
  await expect(hal.call("records.change", cheaper)).rejects.toMatchObject(notAllowed);
  await expect(
    hal.call("records.create", {
      ...place,
      id: "new",
      values: { name: "Kiri", ...cheaper.values },
    }),
  ).rejects.toMatchObject(notAllowed);
  // What they can change stays theirs to change, and the amount stays as it was.
  await hal.call("records.change", {
    ...place,
    version: record.version,
    values: { name: "Asha Rao" },
  });
  expect((await olga.call("records.open", place)).record.values).toMatchObject({
    name: "Asha Rao",
    paid: { $money: [4200, "GBP"] },
  });
});

it("reads a pledge and a staff question as the page with the form writes them", async () => {
  await openSite(
    siteOf({
      languages: ["en-GB", "de"],
      collections: {
        pledges: {
          made: "form",
          staffQuestions: true,
          fields: {
            gift: { kind: "money", currency: "KWD" },
            terms: {
              kind: "group",
              fields: {
                monthly: { kind: "money", currency: "KWD" },
                share: { kind: "number", decimals: 3 },
              },
            },
          },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const { revision } = await olga.call("records.save_questions", {
    collection: "pledges",
    questions: [{ id: "people", field: { kind: "number", label: "How many of you?" } }],
    revision: null,
  });
  const send = (page: string, amount: string) =>
    onSite("/pakshi/forms/pledges", {
      method: "POST",
      body: new URLSearchParams({
        gift: amount,
        "terms.monthly": amount,
        // `<input type="number">` sends a point in every language.
        "terms.share": "1.250",
        "answers.people": "1250",
        "pakshi.question-revision": revision ?? "",
        "pakshi.waited": "60000",
      }),
      headers: {
        Accept: "application/json",
        "Accept-Language": "fr-FR",
        Referer: `https://site.example${page}`,
      },
    });
  const saved = async () => {
    const list = { ...listing, collection: "pledges", show: "all" } as const;
    return (await olga.call("records.list", list)).items.map(({ values }) => values);
  };
  const pledge = (units: number) => ({
    gift: { $money: [units, "KWD"] },
    terms: { monthly: { $money: [units, "KWD"] }, share: 1.25 },
    answers: [{ answer: "1250" }],
  });
  const wrong = await send("/de/help", "1.2.50");
  expect(wrong.status).toBe(422);
  expect(await wrong.json()).toMatchObject({
    errors: { gift: expect.any(String), "terms.monthly": expect.any(String) },
  });
  expect(await saved()).toEqual([]);

  expect((await send("/de/help", "1.250")).status).toBe(200);
  expect(await saved()).toMatchObject([pledge(1_250_000)]);
  expect((await send("/en-GB/help", "1.250")).status).toBe(200);
  const all = await saved();
  expect(all).toHaveLength(2);
  expect(all.map(({ gift }) => gift)).toContainEqual({ $money: [1250, "KWD"] });
});
