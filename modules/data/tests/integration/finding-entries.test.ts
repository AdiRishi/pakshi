import { expect, it } from "vitest";

import { collection, openSite, siteOf, text } from "../site.ts";

const familyId = { kind: "reference", to: "families", visitor: "read", optional: true } as const;

it("finds people's families but no titles from a form that the helper can't read", async () => {
  const site = await openSite(
    siteOf(
      {
        courses: collection("content", { title: text }),
        families: collection("records", { name: text }),
        enquiries: collection("form", { name: text }),
      },
      { accounts: { join: "app", signInWith: [], fields: { familyId } } },
    ),
  );
  await site.create("families", { name: "Rao" }, { staff: null });
  await site.submit("enquiries", { name: "Ravi Nair" });
  const helper = {
    staff: {
      id: "hal",
      name: "Hal",
      email: "hal@example.com",
      permissions: ["people.read", "people.edit"],
      hasAuthenticator: false,
      passedSecondStep: false,
      language: "en",
    },
  } as const;
  const find = (name: string, asker?: typeof helper) =>
    site.staff("entries.find", { collection: name, search: null }, asker);
  expect(await find("families", helper)).toMatchObject([{ title: "Rao" }]);
  expect(await find("enquiries")).toMatchObject([{ title: "Ravi Nair" }]);
  await expect(find("enquiries", helper)).rejects.toMatchObject({ code: "not_found" });
  await expect(find("courses", helper)).rejects.toMatchObject({ code: "not_found" });
});
