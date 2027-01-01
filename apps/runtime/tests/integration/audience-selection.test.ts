import { expect, it } from "vitest";

import { askAsSite, openSite, siteOf } from "../support/studio.ts";

it("refuses writes and business reads from an expired selection without restricting ordinary calls", async () => {
  await openSite(siteOf({ collections: { visits: { made: "records", fields: {} } } }));
  const selection = {
    id: "mira",
    name: "Mira",
    press: "one",
    button: null,
    selection: "expired",
    permissions: [],
    hasAuthenticator: false,
    passedSecondStep: false,
  };
  const create = (id: string, by: typeof selection | null) =>
    askAsSite(
      "data.write",
      { changes: [{ change: "create", collection: "visits", id, values: {} }] },
      by,
    );
  const count = (by: typeof selection | null) =>
    askAsSite("data.count", { collection: "visits", language: null, where: {} }, by);
  const [denied, accepted] = await Promise.all([create("one", selection), create("two", null)]);
  expect(await accepted.json()).toMatchObject({ ok: [{ id: "two" }] });
  expect(await denied.json()).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await (await count(selection)).json()).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await (await count(null)).json()).toEqual({ ok: 1 });
});
