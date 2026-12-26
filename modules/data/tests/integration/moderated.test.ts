import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { approveRecord, sendRecordBack } from "../../src/studio/records/moderate.ts";
import { openRecord } from "../../src/studio/records/open.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const [asha, tom, nobody] = [signedInAs("asha"), signedInAs("tom"), signedInAs(null)];

const shopWith = (moderated: boolean) =>
  siteOf({
    articles: collection("records", { name: text }),
    reviews: collection(
      "records",
      {
        words: text,
        size: { kind: "text", optional: true },
        email: { kind: "text", private: true, optional: true },
        link: { kind: "privateLink", path: "/reviews/$token" },
        productId: {
          kind: "reference",
          to: "articles",
          optional: true,
          whenDeleted: "clear",
        },
      },
      {
        owned: true,
        whenAccountDeleted: "delete",
        unique: [["accountId", "productId"]],
        ...(moderated && { moderated: { except: ["size"] } }),
      },
    ),
  });

async function openShop() {
  const site = await openSite(shopWith(true));
  const words = async (options = {}, asker = nobody) =>
    (await site.list("reviews", options, asker)).items.map((one) => one["words"]);
  const approve = (id: string, version?: string | null) =>
    site.during(approveRecord({ collection: "reviews", id, ...(version && { version }) }));
  return { ...site, words, approve };
}
const change = (id: string, set: Record<string, Json>) => ({
  change: "update" as const,
  collection: "reviews",
  id,
  values: set,
  if: null,
});

it("shows everybody what staff approved, while a later version waits", async () => {
  const site = await openShop();
  const waitsNow = async () => {
    const { record } = await site.during(openRecord({ collection: "reviews", id }));
    return record.moderation?.version ?? "";
  };
  const { id } = await site.create("reviews", { words: "Lovely" }, asha);
  expect(await site.words()).toEqual([]);
  expect(await site.words({ latest: true }, asha)).toEqual(["Lovely"]);
  expect(await site.words({ latest: true }, tom)).toEqual([]);

  // Another field that changes at once doesn't stand in the way.
  const first = await waitsNow();
  await site.write([change(id, { size: "S" })]);
  await site.approve(id, first);
  expect(await site.words()).toEqual(["Lovely"]);

  await site.write([change(id, { words: "Dreadful", size: "M" })], asha);
  expect((await site.list("reviews", {}, nobody)).items).toMatchObject([
    { words: "Lovely", size: "M" },
  ]);
  expect(await site.during(openRecord({ collection: "reviews", id }))).toMatchObject({
    record: { values: { words: "Dreadful" }, moderation: { state: "waiting" } },
    approved: { words: "Lovely" },
  });
  // Nobody has read these words.
  const second = await waitsNow();
  await expect(site.approve(id, first)).rejects.toMatchObject({ code: "condition" });

  await site.during(sendRecordBack({ collection: "reviews", id, note: " Be kind. " }));
  await site.write([change(id, { size: "L" })]);
  const back = { latest: true, where: { moderation: "sent_back" } };
  expect((await site.list("reviews", back, asha)).items).toMatchObject([
    { words: "Dreadful", moderation: { state: "sent_back", isOnline: true, note: "Be kind." } },
  ]);
  // A colleague still has it open as it was before it was sent back.
  await expect(site.approve(id, second)).rejects.toMatchObject({ code: "condition" });
  expect(await site.words()).toEqual(["Lovely"]);

  // Whoever goes back to the approved words has nothing that waits.
  await site.write([change(id, { words: "Lovely" })], asha);
  expect(await site.get("reviews", id, { latest: true }, asha)).toMatchObject({
    moderation: { state: "approved", note: null },
  });
});

it("doesn't tell a visitor whose an approved record is", async () => {
  const site = await openShop();
  const product = await site.create("articles", { name: "Shawl" });
  const review = await site.create(
    "reviews",
    { words: "Warm", productId: product.id, email: "asha@home.example" },
    asha,
  );
  await site.approve(review.id);

  const include = ["account"];
  const seen = await site.get("reviews", review.id, { include, withPrivate: true }, tom);
  expect(seen).toMatchObject({ opened: false, accountId: null, paymentId: null });
  expect(seen?.["account"]).toEqual({ name: "Name of asha" });
  expect(seen).not.toHaveProperty("email");
  expect(await site.get("reviews", review.id, { withPrivate: true }, asha)).toMatchObject({
    opened: true,
    accountId: "asha",
    email: "asha@home.example",
  });
  expect(await site.get("reviews", review.id)).toMatchObject({ accountId: "asha" });

  const owners = { withPrivate: true, latest: true };
  expect(await site.get("reviews", review.id, owners, asha)).toHaveProperty("link.$link");
  expect(await site.get("reviews", review.id, { withPrivate: true })).toMatchObject({ link: null });

  for (const options of [{ where: { accountId: "asha" } }, { where: { paymentId: null } }])
    await expect(site.list("reviews", options, tom)).rejects.toMatchObject({ code: "invalid" });
  const mine = { productId: product.id };
  await expect(site.get("reviews", mine, {}, asha)).rejects.toMatchObject({ code: "invalid" });
  expect(await site.get("reviews", mine, { latest: true }, asha)).toMatchObject({ words: "Warm" });
});

it("lets wait what the site before saves right after a release that asks for approval", async () => {
  const site = await openSite(shopWith(false));
  await site.create("reviews", { words: "Before" }, asha);
  await site.release(shopWith(true));
  await site.create("reviews", { words: "Late" }, { ...tom, release: 1 });
  await site.runJob("data.tidy", {});
  const online = (await site.list("reviews", {}, nobody)).items;
  expect(online.map((one) => one["words"])).toEqual(["Before"]);
  const waiting = { latest: true, where: { moderation: "waiting" } };
  expect((await site.list("reviews", waiting)).items).toMatchObject([{ words: "Late" }]);
});

it("doesn't bring back an approved record that points at something deleted meanwhile", async () => {
  const site = await openShop();
  const article = await site.create("articles", { name: "Shawl" });
  const { id } = await site.create("reviews", { words: "Warm", productId: article.id }, asha);
  await site.approve(id);
  await site.write([change(id, { words: "Itchy", productId: null })], asha);
  await site.release(shopWith(false));
  await site.delete("articles", article.id);
  await site.release(shopWith(true));
  expect(await site.words()).toEqual([]);
  expect(await site.get("reviews", id, { latest: true }, asha)).toMatchObject({
    moderation: { state: "waiting", isOnline: false },
  });
});

it("doesn't approve what a release didn't show, and gives it a new version once it does", async () => {
  const album: FieldDefinition = { kind: "list", optional: true, fields: { name: text } };
  const notes = (hasAlbum: boolean) =>
    siteOf({
      notes: collection(
        "records",
        { words: text, ...(hasAlbum && { album }) },
        { moderated: true },
      ),
    });
  const site = await openSite(notes(true));
  const versionOf = async (id: string) => {
    const { record } = await site.during(openRecord({ collection: "notes", id }));
    return record.moderation?.version ?? "";
  };
  const pages = [{ name: "Nobody has seen this" }];
  const [first, second] = [
    await site.create("notes", { words: "One", album: pages }),
    await site.create("notes", { words: "Two", album: pages }),
  ];
  await site.release(notes(false));
  const seen = await versionOf(second.id);
  await site.during(approveRecord({ collection: "notes", id: first.id }));

  await site.release(notes(true));
  expect((await site.list("notes", {}, nobody)).items).toMatchObject([{ words: "One", album: [] }]);
  expect(await site.get("notes", first.id, { latest: true })).toMatchObject({
    moderation: { state: "waiting", isOnline: true },
  });
  await expect(
    site.during(approveRecord({ collection: "notes", id: second.id, version: seen })),
  ).rejects.toMatchObject({ code: "condition" });
});

it("keeps the place of a record in a list when a counter changes", async () => {
  const site = await openSite(
    siteOf({
      reviews: collection(
        "records",
        { words: text, stars: { kind: "number" }, likes: { kind: "number", optional: true } },
        { moderated: { except: ["likes"] } },
      ),
    }),
  );
  for (const id of ["one", "two", "three"]) {
    await site.write([
      { change: "create", collection: "reviews", id, values: { words: id, stars: 5 } },
    ]);
    await site.during(approveRecord({ collection: "reviews", id }));
  }
  const best = async () =>
    (await site.list("reviews", { orderBy: [["stars", "desc"]] }, signedInAs(null))).items.map(
      ({ id }) => id,
    );
  const before = await best();
  await site.write([
    { change: "update", collection: "reviews", id: "one", values: { likes: 1 }, if: null },
  ]);
  expect(await best()).toEqual(before);
});
