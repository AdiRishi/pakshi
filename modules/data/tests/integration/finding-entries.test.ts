import type { Staff } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { type Asker, collection, openSite, siteOf, text } from "../site.ts";

const optional = { kind: "text", optional: true } as const;
const familyId = { kind: "reference", to: "families", visitor: "read", optional: true } as const;
const definition = siteOf(
  {
    courses: collection("content", { title: text }),
    families: collection("records", { name: text, phone: optional, note: optional }),
    bookings: collection("records", { familyId: { kind: "reference", to: "families" } }),
    enquiries: collection("form", { name: text }),
  },
  { accounts: { join: "app", signInWith: [], fields: { familyId } } },
);
const withRights = (...permissions: Staff["permissions"]): Asker => ({
  staff: {
    id: "hal",
    name: "Hal",
    email: "hal@example.com",
    permissions,
    hasAuthenticator: false,
    passedSecondStep: false,
    language: "en",
  },
});
const helper = withRights("people.read", "people.edit");

it("finds people's families but no titles from a form that the helper can't read", async () => {
  const site = await openSite(definition);
  await site.create("families", { name: "Rao" }, { staff: null });
  await site.submit("enquiries", { name: "Ravi Nair" });
  const find = (name: string, asker?: Asker) =>
    site.staff("entries.find", { collection: name, search: null }, asker);
  expect(await find("families", helper)).toMatchObject([{ title: "Rao" }]);
  expect(await find("enquiries")).toMatchObject([{ title: "Ravi Nair" }]);
  await expect(find("enquiries", helper)).rejects.toMatchObject({ code: "not_found" });
  await expect(find("courses", helper)).rejects.toMatchObject({ code: "not_found" });
});

it("matches a family's phone and note only for staff who can read families", async () => {
  const site = await openSite(definition);
  const family = { name: "Rao", phone: "0400 111 222", note: "Owes two terms" };
  await site.create("families", family, { staff: null });
  const inPeople = (search: string, asker?: Asker) =>
    site.staff("entries.find", { collection: "families", search }, asker);
  const inBookings = (search: string, asker?: Asker) =>
    site.staff(
      "records.choices",
      { collection: "bookings", to: "families", language: "en", search },
      asker,
    );
  const desk = withRights("bookings.read", "bookings.edit");
  for (const [find, asker] of [
    [inPeople, helper],
    [inBookings, desk],
  ] as const) {
    expect(await find("rao", asker)).toMatchObject([{ title: "Rao" }]);
    for (const word of ["0400", "owes"]) {
      expect.soft(await find(word, asker)).toEqual([]);
      expect(await find(word)).toMatchObject([{ title: "Rao" }]);
    }
  }
});
