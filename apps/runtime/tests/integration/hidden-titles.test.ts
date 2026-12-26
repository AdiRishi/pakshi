import { expect, it } from "vitest";

import { askAsSite, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("names nothing after a text that the site hides from staff", async () => {
  await openSite(
    siteOf({
      collections: {
        enquiries: {
          made: "form",
          label: "Enquiries",
          fields: { reason: { kind: "text", staff: "hidden" }, town: { kind: "text" } },
        },
        // It has no text of its own, so it is called what it points at.
        answers: { made: "content", fields: { about: { kind: "reference", to: "enquiries" } } },
      },
    }),
  );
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
    staff: null,
    kinds: [],
    thing: { kind: "entry", collection: "enquiries", id },
    search: "",
    from: null,
    until: null,
    cursor: null,
  });
  expect(log.items).toMatchObject([
    { says: 'Changed York, with the button "Sort"', changes: [{ before: "Leeds", after: "York" }] },
  ]);
  expect(JSON.stringify([sent, home, versions, log])).not.toContain("landlord");
});
