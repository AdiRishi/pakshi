import { shopCollections, type SiteDefinition } from "@repo/definition";
import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, setPrices, siteOf } from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const siteWith = (collections: SiteDefinition["collections"]) =>
  siteOf({
    payments: { currencies: { GBP: "stripe" } },
    shop,
    collections: { ...collections, ...shopCollections(shop) },
  });

it("lets an editor write about sizes, and only whoever may change prices gives them one", async () => {
  await openSite(siteWith({}));
  const olga = await openAsOwner();
  const ed = await openAsColleague(olga, "Ed", "editor");
  const hat = { collection: "shop/products", id: "hat" };
  const { revision } = await ed.call("content.save_draft", {
    ...hat,
    language: "en",
    seo: null,
    values: { title: "Hat", variants: [{ id: "s", sku: "HAT-S" }] },
    revision: null,
  });
  const publish = () => ed.call("content.publish", { ...hat, languages: ["en"], revision });
  await expect(publish()).rejects.toMatchObject({
    code: "invalid",
    problems: [{ path: "variants.1.price" }],
  });
  await expect(setPrices(ed, hat.id, { s: 100 })).rejects.toMatchObject({ code: "not_allowed" });
  await setPrices(olga, hat.id, { s: 2000 });
  await publish();
  // They see that there is a price, but not which.
  expect(await ed.call("shop.prices", { products: [hat.id] })).toMatchObject([
    { variant: "s", isOnSale: true, price: { $money: null } },
  ]);
  expect(await ed.call("shop.price_list", { products: [hat.id] })).toMatchObject([
    {
      from: { $money: null },
      to: { $money: null },
      variants: [{ variant: "s", price: { $money: null } }],
    },
  ]);
});

it("shows an owner what a role sees, and lets them change nothing meanwhile", async () => {
  await openSite(
    siteOf({
      collections: {
        articles: {
          made: "content",
          path: "/news/$slug",
          fields: { title: { kind: "text" }, slug: { kind: "slug", from: "title" } },
        },
        guests: { made: "records", fields: { name: { kind: "text" } } },
      },
      roles: {
        desk: { label: "Desk", can: ["guests.read", "articles.edit"] },
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  await olga.call("records.create", { collection: "guests", id: "g", values: { name: "Ada" } });
  const storm = { collection: "articles", id: "storm", language: "en" };
  const draft = { ...storm, values: { title: "Storm" }, seo: null };
  const { revision } = await olga.call("content.save_draft", { ...draft, revision: null });
  const upload = await olga.call("files.start_upload", {
    name: "film.mp4",
    type: "video/mp4",
    bytes: 100,
    modified: 0,
    accepts: { image: false, types: null, maxMb: null },
  });

  const asDesk = createStaffClient({ send: olga.send, asRole: () => "desk" });
  const preview = await asDesk.call("staff.me", {});
  expect(preview).toMatchObject({
    name: "Olga",
    role: { id: "desk", label: "Desk" },
    isLooking: true,
    permissions: expect.arrayContaining(["guests.read", "articles.edit"]),
  });
  expect(preview.permissions).not.toContain("staff.edit");
  expect(preview.permissions).not.toContain("guests.edit");
  await expect(asDesk.call("staff.list", {})).rejects.toMatchObject({ code: "not_allowed" });
  const guests = {
    collection: "guests",
    search: null,
    where: {},
    orderBy: [],
    show: "all",
  } as const;
  await expect(asDesk.call("records.list", { ...guests, cursor: null })).resolves.toMatchObject({
    items: [{ id: "g" }],
  });

  const changesNothing = { code: "not_allowed", message: expect.stringContaining("Desk") };
  // The role may do each of these.
  await expect(asDesk.call("content.save_draft", { ...draft, revision })).rejects.toMatchObject(
    changesNothing,
  );
  await expect(asDesk.call("content.preview", storm)).rejects.toMatchObject(changesNothing);
  await expect(asDesk.call("staff.sign_out", {})).rejects.toMatchObject(changesNothing);
  await expect(
    asDesk.callMany(
      "content.delete",
      { collection: "articles" },
      { list: { ...guests, collection: "articles", language: "en" }, ids: ["storm"] },
      { id: crypto.randomUUID() },
    ),
  ).rejects.toMatchObject(changesNothing);
  const part = await olga.send(`/staff/uploads/${upload.id}/1`, {
    method: "PUT",
    body: "x",
    headers: { "Pakshi-Role": "desk" },
  });
  expect(await part.json()).toMatchObject({ refused: { code: "not_allowed" } });

  const unchanged = await olga.call("content.open", { collection: "articles", id: "storm" });
  expect(unchanged.state?.revision).toBe(revision);
});

it("accepts a role written in Hindi and refuses missing or more privileged roles", async () => {
  await openSite(
    siteOf({
      roles: { पैकर: { label: "पैकर", can: ["people.read"] } },
      accounts: { join: "anyone", fields: {}, signInWith: ["email"] },
    }),
  );
  const olga = await openAsOwner();
  // A header can't carry these letters as they are.
  const asPacker = createStaffClient({ send: olga.send, asRole: () => "पैकर" });
  expect(await asPacker.call("staff.me", {})).toMatchObject({ role: { label: "पैकर" } });
  // Studio goes back to their own role after this code.
  const asNobody = createStaffClient({ send: olga.send, asRole: () => "gone" });
  await expect(asNobody.call("staff.me", {})).rejects.toMatchObject({ code: "not_allowed" });

  // Nobody gets more with it than they have.
  const wes = await openAsColleague(olga, "Wes", "पैकर");
  const asOwner = createStaffClient({ send: wes.send, asRole: () => "owner" });
  await expect(asOwner.call("staff.me", {})).rejects.toMatchObject({ code: "not_allowed" });
});
