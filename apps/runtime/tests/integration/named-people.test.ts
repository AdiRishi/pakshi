import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import {
  askAsSite,
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
} from "../support/studio.ts";

it("calls somebody without a name by their address, only for staff who may look people up", async () => {
  await openSite(
    siteOf({
      accounts: { join: "anyone", signInWith: ["email"], fields: {} },
      roles: { helper: { label: "Helper", can: ["meals.edit"] } },
      collections: {
        meals: { made: "records", fields: { dish: { kind: "text" }, cookId: { kind: "account" } } },
      },
    }),
  );
  const addCook = async (person: { [field: string]: Json }) => {
    const answer = await askAsSite("accounts.add", { person, invite: null }, null);
    return (await answer.json<{ ok: { id: string } }>()).ok.id;
  };
  const asha = await addCook({ email: "asha@home.example", name: "Asha Rao" });
  const nameless = await addCook({ email: "tom@home.example" });
  const olga = await openAsOwner();
  for (const cookId of [asha, nameless])
    await olga.call("records.create", {
      collection: "meals",
      id: cookId,
      values: { dish: "Dal", cookId },
    });

  const hal = await openAsColleague(olga, "Hal", "helper");
  const all = { collection: "meals", show: "all", ...listing } as const;
  const called = async (studio: typeof olga) =>
    (await studio.call("records.list", all)).titles.map(({ title }) => title).toSorted();
  expect(await called(olga)).toEqual(["Asha Rao", "tom@home.example"]);
  expect(await called(hal)).toEqual(["Asha Rao"]);
});
