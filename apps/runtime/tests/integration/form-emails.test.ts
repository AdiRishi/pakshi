import { expect, it } from "vitest";

import {
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";

it("emails the answers of a form only to staff who may read them", async () => {
  await openSite(
    siteOf({
      collections: {
        enquiries: { made: "form", fields: { name: { kind: "text" } }, notify: "staff" },
      },
    }),
  );
  const olga = await openAsOwner();
  await openAsColleague(olga, "Edith", "editor");
  await openAsColleague(olga, "Hal", "helper");
  const body = new FormData();
  body.set("name", "Asha");
  body.set("pakshi.waited", "60000");
  await onSite("/pakshi/forms/enquiries", { method: "POST", body });
  await settle();
  const told = (await readEmails()).filter(({ subject }) => subject === "Enquiries: Asha");
  expect(told.map(({ to }) => to)).toEqual(["hal@site.example", "olga@site.example"]);
});
