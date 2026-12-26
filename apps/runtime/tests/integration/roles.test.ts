import { shopCollections, type SiteDefinition } from "@repo/definition";
import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const siteWith = (collections: SiteDefinition["collections"]) =>
  siteOf({
    payments: { currencies: { GBP: "stripe" } },
    shop,
    collections: { ...collections, ...shopCollections(shop, "GBP") },
  });
const pounds = (amount: number) => ({ $money: [amount * 100, "GBP"] });

it("lets an editor write about sizes, and only whoever may change prices change those", async () => {
  await openSite(siteWith({}));
  const olga = await openAsOwner();
  const ed = await openAsColleague(olga, "Ed", "editor");
  const hat = { collection: "shop/products", id: "hat", language: "en", seo: null };
  const small = { id: "s", price: pounds(20), was: pounds(25), sku: "HAT" };
  const { revision } = await olga.call("content.save_draft", {
    ...hat,
    values: { title: "Hat", variants: [small] },
    revision: null,
  });
  // They see no amount, so Studio sends it back as hidden. A new size starts without one.
  const hidden = { ...small, price: { $money: null }, was: { $money: null } };
  const saved = await ed.call("content.save_draft", {
    ...hat,
    values: {
      variants: [
        { ...hidden, sku: "HAT-S" },
        { id: "m", price: null },
      ],
    },
    revision,
  });
  const { languages } = await olga.call("content.open", { collection: hat.collection, id: hat.id });
  expect(languages[0]?.values).toMatchObject({
    variants: [
      { ...small, sku: "HAT-S" },
      { id: "m", price: null },
    ],
  });
  // Without its size a price would be gone as well.
  for (const variant of [
    { ...hidden, price: pounds(1) },
    { ...hidden, id: "l", price: pounds(1) },
    { id: "m", price: { $money: null } },
  ])
    await expect(
      ed.call("content.save_draft", {
        ...hat,
        values: { variants: [variant] },
        revision: saved.revision,
      }),
    ).rejects.toMatchObject({
      code: "not_allowed",
      message: expect.stringContaining('"Price"'),
    });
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
        पैकर: { label: "पैकर", can: ["guests.read"] },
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
  expect(await asDesk.call("staff.me", {})).toMatchObject({
    name: "Olga",
    role: { id: "desk", label: "Desk" },
    isLooking: true,
    permissions: expect.not.arrayContaining(["staff.edit", "guests.edit"]),
  });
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

  // A header can't carry these letters as they are.
  const asPacker = createStaffClient({ send: olga.send, asRole: () => "पैकर" });
  expect(await asPacker.call("staff.me", {})).toMatchObject({ role: { label: "पैकर" } });
  // Studio goes back to their own role after this code.
  const asNobody = createStaffClient({ send: olga.send, asRole: () => "gone" });
  await expect(asNobody.call("staff.me", {})).rejects.toMatchObject({ code: "not_allowed" });

  // Nobody gets more with it than they have.
  const wes = await openAsColleague(olga, "Wes", "desk");
  const asOwner = createStaffClient({ send: wes.send, asRole: () => "owner" });
  await expect(asOwner.call("staff.me", {})).rejects.toMatchObject({ code: "not_allowed" });
});
