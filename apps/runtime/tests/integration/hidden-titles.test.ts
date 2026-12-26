import { expect, it } from "vitest";

import { askAsSite, listing, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const site = siteOf({
  collections: {
    enquiries: {
      made: "form",
      label: "Enquiries",
      fields: { reason: { kind: "text", staff: "hidden" }, town: { kind: "text" } },
    },
    // It has no text of its own, so it is called what it points at.
    answers: { made: "content", fields: { about: { kind: "reference", to: "enquiries" } } },
    clients: { made: "records", staff: "hidden", fields: { name: { kind: "text" } } },
    visits: {
      made: "records",
      fields: { client: { kind: "reference", to: "clients" }, day: { kind: "date" } },
    },
  },
});

it("names nothing after a text that the site hides from staff", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const body = new FormData();
  body.set("pakshi.opened", String(Date.now() - 60_000));
  body.set("reason", "My landlord hits me");
  body.set("town", "Leeds");
  await onSite("/pakshi/forms/enquiries", {
    method: "POST",
    body,
    headers: { Origin: "https://site.example", Accept: "application/json" },
  });
  const everything = { search: null, where: {}, orderBy: [], limit: 10, cursor: null } as const;
  const sent = await olga.call("records.list", {
    collection: "enquiries",
    show: "all",
    ...everything,
  });
  const answer = { collection: "answers", id: "one" };
  const { revision } = await olga.call("content.save_draft", {
    ...answer,
    language: "en",
    values: { about: sent.items[0]?.id ?? "" },
    seo: null,
    revision: null,
  });
  await olga.call("content.publish", { ...answer, languages: ["en"], revision });

  const home = await olga.call("attention.list", {});
  const versions = await olga.call("content.versions", answer);
  expect(home.filter(({ section }) => section === "lately").map(({ title }) => title)).toEqual([
    "Leeds",
    "Leeds",
  ]);
  expect(versions.map(({ title }) => title)).toEqual(["Leeds"]);
  // The code of a button may change it, and the log says only that the record was changed.
  const change = { change: "update", collection: "enquiries", mine: false, if: null };
  const id = sent.items[0]?.id ?? "";
  const pressedBy = {
    permissions: [],
    hasAuthenticator: false,
    passedSecondStep: false,
    id: "olga",
    name: "Olga",
    press: "1",
    button: "Sort",
  };
  const values = { reason: "The landlord again", town: "York" };
  const written = await askAsSite(
    "data.write",
    { changes: [{ ...change, id, values }] },
    pressedBy,
  );
  expect(await written.json()).toMatchObject({ ok: [{ reason: "The landlord again" }] });
  const log = await olga.call("activity.list", {
    thing: { kind: "entry", collection: "enquiries", id },
    search: null,
    cursor: null,
  });
  expect(log.items).toMatchObject([
    { says: 'Changed York, with the button "Sort"', changes: [{ before: "Leeds", after: "York" }] },
  ]);
  expect(JSON.stringify([sent, home, versions, log])).not.toContain("landlord");
});

it("names nothing after a collection that the site hides from staff", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await askAsSite(
    "data.write",
    {
      changes: [
        { change: "create", collection: "clients", id: "a", values: { name: "Asha Rao" } },
        {
          change: "create",
          collection: "visits",
          id: "v",
          values: { client: "a", day: "2027-03-01" },
        },
      ].map((change) => ({ ...change, mine: false })),
    },
    null,
  );
  const visits = await olga.call("records.list", {
    collection: "visits",
    show: "all",
    ...listing,
  });
  expect(visits.items.map(({ title }) => title)).toEqual(["Mon, Mar 1, 2027"]);
  const found = await olga.call("find.everything", { words: "asha" });
  expect(found.flatMap(({ items }) => items)).toEqual([]);
  await expect(olga.call("find.everything", { words: " a " })).rejects.toMatchObject({
    code: "invalid",
  });
  expect(JSON.stringify(visits)).not.toContain("Asha");
});
