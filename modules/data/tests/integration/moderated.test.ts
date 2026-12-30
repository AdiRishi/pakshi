import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const nobody = signedInAs(null);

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
    site.staff("records.approve", { collection: "reviews", id, ...(version && { version }) });
  const ashaId = await site.account("asha");
  return {
    ...site,
    words,
    approve,
    ashaId,
    asha: signedInAs(ashaId),
    tom: signedInAs(await site.account("tom")),
  };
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
  const { asha, tom } = site;
  const waitsNow = async () => {
    const { record } = await site.staff("records.open", { collection: "reviews", id });
    if (!record.moderation?.version) throw new Error("No review is waiting.");
    return record.moderation.version;
  };
  const { id } = await site.create("reviews", { words: "Lovely" }, asha);
  expect(await site.words()).toEqual([]);
  expect(await site.words({ latest: true }, asha)).toEqual(["Lovely"]);
  expect(await site.words({ latest: true }, tom)).toEqual([]);
  expect(await site.count("reviews", { latest: true }, asha)).toBe(1);
  expect(await site.count("reviews", { latest: true }, tom)).toBe(0);
  expect(await site.count("reviews", {}, nobody)).toBe(0);

  // Another field that changes at once doesn't stand in the way.
  const first = await waitsNow();
  await site.write([change(id, { size: "S" })]);
  await site.approve(id, first);
  expect(await site.words()).toEqual(["Lovely"]);

  await site.write([change(id, { words: "Dreadful", size: "M" })], asha);
  expect((await site.list("reviews", {}, nobody)).items).toMatchObject([
    { words: "Lovely", size: "M" },
  ]);
  expect(await site.staff("records.open", { collection: "reviews", id })).toMatchObject({
    record: { values: { words: "Dreadful" }, moderation: { state: "waiting" } },
    approved: { words: "Lovely" },
  });
  // Nobody has read these words.
  const second = await waitsNow();
  await expect(site.approve(id, first)).rejects.toMatchObject({ code: "condition" });

  await site.staff("records.send_back", { collection: "reviews", id, note: " Be kind. " });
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

it("shows the reviewer's name to other readers but keeps their email and account ID private", async () => {
  const site = await openShop();
  const { asha, tom, ashaId } = site;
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
  expect(seen?.["account"]).toEqual({ name: "asha" });
  expect(seen).not.toHaveProperty("email");
  expect(await site.get("reviews", review.id, { withPrivate: true }, asha)).toMatchObject({
    opened: true,
    accountId: ashaId,
    email: "asha@home.example",
  });
  expect(await site.get("reviews", review.id)).toMatchObject({ accountId: ashaId });

  const owners = { withPrivate: true, latest: true };
  expect(await site.get("reviews", review.id, owners, asha)).toHaveProperty("link.$link");
  expect(await site.get("reviews", review.id, { withPrivate: true })).toMatchObject({ link: null });

  for (const options of [{ where: { accountId: ashaId } }, { where: { paymentId: null } }])
    await expect(site.list("reviews", options, tom)).rejects.toMatchObject({ code: "invalid" });
  const mine = { productId: product.id };
  await expect(site.get("reviews", mine, {}, asha)).rejects.toMatchObject({ code: "invalid" });
  expect(await site.get("reviews", mine, { latest: true }, asha)).toMatchObject({ words: "Warm" });
});

it("keeps existing reviews searchable by their public words when moderation goes live", async () => {
  const site = await openSite(shopWith(false));
  const asha = signedInAs(await site.account("asha"));
  const { id } = await site.create("reviews", { words: "Soft linen" }, asha);
  await site.release(shopWith(true));
  await site.write([change(id, { words: "Rough cotton" })], asha);

  const find = (contains: string) =>
    site.count("reviews", { where: { words: { contains } } }, nobody);
  expect(await find("linen")).toBe(1);
  expect(await find("cotton")).toBe(0);
});

it("holds an older release's new review for approval when moderation goes live", async () => {
  const site = await openSite(shopWith(false));
  const asha = signedInAs(await site.account("asha"));
  const tom = signedInAs(await site.account("tom"));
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
  const { asha } = site;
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
    const { record } = await site.staff("records.open", { collection: "notes", id });
    if (!record.moderation?.version) throw new Error("No review is waiting.");
    return record.moderation.version;
  };
  const pages = [{ name: "Nobody has seen this" }];
  const [first, second] = [
    await site.create("notes", { words: "One", album: pages }),
    await site.create("notes", { words: "Two", album: pages }),
  ];
  await site.release(notes(false));
  const seen = await versionOf(second.id);
  await site.staff("records.approve", { collection: "notes", id: first.id });

  await site.release(notes(true));
  expect((await site.list("notes", {}, nobody)).items).toMatchObject([{ words: "One", album: [] }]);
  expect(await site.get("notes", first.id, { latest: true })).toMatchObject({
    moderation: { state: "waiting", isOnline: true },
  });
  await expect(
    site.staff("records.approve", { collection: "notes", id: second.id, version: seen }),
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
    await site.staff("records.approve", { collection: "reviews", id });
  }
  const best = async () =>
    (await site.list("reviews", { orderBy: [["stars", "desc"]] }, signedInAs(null))).items.map(
      ({ id }) => id,
    );
  expect(await best()).toEqual(["three", "two", "one"]);
  const orderBy = [["stars", "desc"]] as const;
  const first = await site.list("reviews", { orderBy, limit: 2 }, nobody);
  expect(first.items.map(({ id }) => id)).toEqual(["three", "two"]);
  await site.write([
    { change: "update", collection: "reviews", id: "one", values: { likes: 1 }, if: null },
  ]);
  const next = await site.list("reviews", { orderBy, limit: 2, cursor: first.nextCursor }, nobody);
  expect(next.items).toMatchObject([{ id: "one", likes: 1 }]);
  expect(await best()).toEqual(["three", "two", "one"]);
});

it("leaves a review waiting when an older approval would omit its required title", async () => {
  const reviews = (hasTitle: boolean) =>
    siteOf({
      reviews: collection(
        "records",
        { words: text, ...(hasTitle && { title: text }) },
        { moderated: true },
      ),
    });
  const site = await openSite(reviews(false));
  await site.release(reviews(true));
  const { id } = await site.create("reviews", { title: "Shawl", words: "Warm" });
  const review = { collection: "reviews", id };
  await expect(site.staff("records.approve", review, { release: 1 })).rejects.toMatchObject({
    code: "invalid",
    fields: ["title"],
  });
  expect(await site.get("reviews", id, {}, nobody)).toBeNull();
  expect(await site.get("reviews", id, { latest: true })).toMatchObject({
    title: "Shawl",
    moderation: { state: "waiting" },
  });
  await site.staff("records.approve", review);
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({
    title: "Shawl",
    words: "Warm",
  });
});

it("keeps a required reference on the approved copy when only it still names the article", async () => {
  const shop = (optional: boolean) =>
    siteOf({
      articles: collection("records", { name: text }),
      reviews: collection(
        "records",
        {
          articleId: {
            kind: "reference",
            to: "articles",
            optional,
            whenDeleted: optional ? "clear" : "refuse",
          },
        },
        { moderated: true },
      ),
    });
  const site = await openSite(shop(true));
  const first = await site.create("articles", { name: "Scarf" });
  const second = await site.create("articles", { name: "Shawl" });
  const { id } = await site.create("reviews", { articleId: first.id });
  await site.staff("records.approve", { collection: "reviews", id });
  await site.update("reviews", id, { articleId: second.id });
  await site.release(shop(false));
  await expect(
    site.write(
      [{ change: "delete", collection: "articles", id: first.id, forever: false, if: null }],
      { release: 1 },
    ),
  ).rejects.toMatchObject({
    code: "invalid",
    collection: "reviews",
    fields: ["articleId"],
  });
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({ articleId: first.id });
  expect(await site.get("reviews", id, { latest: true })).toMatchObject({ articleId: second.id });
  expect(await site.get("articles", first.id)).toEqual(first);
});

it("protects the venue a waiting review still needs before staff approve it", async () => {
  const reviews = collection(
    "records",
    { venueId: { kind: "reference", to: "venues" } },
    { moderated: true },
  );
  const site = await openSite(siteOf({ reviews, venues: collection("records", { name: text }) }));
  const venue = await site.create("venues", { name: "Hall" });
  const { id } = await site.create("reviews", { venueId: venue.id });
  const pages = siteOf({ reviews, venues: collection("content", { name: text }) });
  await expect(site.prepareRelease(pages)).rejects.toMatchObject({
    code: "invalid",
    collection: "reviews",
    fields: ["venueId"],
  });
  expect(await site.get("reviews", id, {}, nobody)).toBeNull();
  await site.staff("records.approve", { collection: "reviews", id });
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({ venueId: venue.id });
});

it("keeps a renderer that only the approved review still uses", async () => {
  const reviews = (caption: boolean) =>
    siteOf({
      reviews: collection(
        "records",
        {
          parts: {
            kind: "blocks",
            types: { byline: { words: text }, ...(caption && { caption: { words: text } }) },
          },
        },
        { moderated: true },
      ),
    });
  const site = await openSite(reviews(true));
  const parts = (type: string) => [{ id: "a", type, words: "Warm" }];
  const { id } = await site.create("reviews", { parts: parts("caption") });
  const review = { collection: "reviews", id };
  await site.staff("records.approve", review);
  await site.update("reviews", id, { parts: parts("byline") });
  await expect(site.prepareRelease(reviews(false))).rejects.toThrow("reviews.parts");
  await site.staff("records.approve", review);
  await site.release(reviews(false));
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({ parts: parts("byline") });
});

it("keeps a waiting review when its reference was added while moderation was off", async () => {
  const reviews = (moderated: boolean, withRoom: boolean) =>
    siteOf({
      rooms: collection("records", { name: text }),
      reviews: collection(
        "records",
        {
          words: text,
          ...(withRoom && { roomId: { kind: "reference", to: "rooms", optional: true } }),
        },
        { moderated },
      ),
    });
  const site = await openSite(reviews(true, false));
  const room = await site.create("rooms", { name: "Suite" });
  const { id } = await site.create("reviews", { words: "Warm" });
  await site.staff("records.approve", { collection: "reviews", id });
  await site.update("reviews", id, { words: "Itchy" });
  await site.release(reviews(false, true));
  await site.update("reviews", id, { roomId: room.id });
  await site.release(reviews(true, true));
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({ roomId: null, words: "Warm" });
  expect(await site.get("reviews", id, { latest: true })).toMatchObject({
    roomId: room.id,
    words: "Itchy",
  });
});

it("updates the approved email from an older site without publishing unapproved words", async () => {
  const reviews = (email: FieldDefinition) =>
    siteOf({
      reviews: collection("records", { words: text, email }, { moderated: { except: ["email"] } }),
    });
  const site = await openSite(reviews(text));
  const { id } = await site.create("reviews", { words: "Soft", email: "ann@example.com" });
  await site.staff("records.approve", { collection: "reviews", id });
  await site.release(reviews({ kind: "text", format: "email" }));
  await site.write([change(id, { words: "Rough", email: "Tom@Example.com" })], { release: 1 });
  expect(await site.get("reviews", id, {}, nobody)).toMatchObject({
    words: "Soft",
    email: "tom@example.com",
  });
  expect(await site.get("reviews", id, { latest: true })).toMatchObject({
    words: "Rough",
    email: "tom@example.com",
  });
});

it("keeps an email approved when an older site changes only its case", async () => {
  const reviews = (email: FieldDefinition) =>
    siteOf({ reviews: collection("records", { email }, { moderated: true }) });
  const site = await openSite(reviews(text));
  const { id } = await site.create("reviews", { email: "ann@example.com" });
  await site.staff("records.approve", { collection: "reviews", id });
  await site.release(reviews({ kind: "text", format: "email" }));
  await site.write([change(id, { email: "Ann@Example.com" })], { release: 1 });
  expect(await site.get("reviews", id, { latest: true })).toMatchObject({
    email: "ann@example.com",
    moderation: { state: "approved" },
  });
});
