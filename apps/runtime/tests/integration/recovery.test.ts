import { productsCollection, shopCollections } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { createStaffClient, decide, StaffRefusal } from "@repo/staff-client";
import { unreliable } from "@repo/testing/replies";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import {
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  setPrices,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";

/*
 * Staff lose the connection at the door of the real Runtime. Each test checks what was saved, and what
 * the client then knows about it.
 */

const shop = { deliverTo: ["GB"], fields: {} };
const bakery = siteOf({
  languages: ["en", "fr"],
  payments: { currencies: { GBP: "stripe" } },
  shop,
  collections: {
    ...shopCollections(shop),
    recipes: {
      made: "content",
      path: "/$language/recipes/$slug",
      fields: {
        title: { kind: "text", translated: true },
        slug: { kind: "slug", from: "title", translated: true },
        note: { kind: "text", translated: true, optional: true },
        steps: {
          kind: "list",
          optional: true,
          fields: {
            text: { kind: "text", translated: true },
            minutes: { kind: "number", optional: true },
          },
        },
      },
    },
  },
  roles: {
    keeper: { label: "Keeper", can: ["stock.edit", "settings.edit"] },
    guest: { label: "Guest", can: ["website.read"] },
  },
});

async function openBakery() {
  await openSite(bakery);
  const owner = await openAsOwner();
  return { owner, ...losing(owner) };
}
/** The same person, on a connection that fails where a test says. */
function losing(studio: Studio) {
  const connection = unreliable(studio.send);
  return { connection, client: createStaffClient({ send: connection.send }) };
}

async function makeScarf(studio: Studio) {
  const { id } = await studio.call("stock.create_item", { name: "Scarf", once: "scarf" });
  const receive =
    (units: number) =>
    <Key extends string>(once: Key) => ({
      once,
      location: "main",
      reason: "received" as const,
      lines: [{ item: id, units }],
      note: null,
    });
  const onShelf = async () =>
    (await studio.call("stock.item", { item: id })).levels.find(
      ({ location }) => location === "main",
    )?.onShelf;
  return { id, receive, onShelf };
}

const linesAbout = async (studio: Studio, operation: string) => {
  const { items } = await studio.call("activity.list", { search: null, limit: 100, cursor: null });
  return items.filter((line) => line.operation === operation);
};

it("knows a lost delivery after fifty others, and doesn't take a corrected number for a new one", async () => {
  const { owner, client, connection } = await openBakery();
  const { receive, onShelf } = await makeScarf(owner);
  const delivery = decide<number>(client, "delivery");
  connection.loseReply("stock.adjust");
  expect(await delivery.send("stock.adjust", receive(2), 2)).toMatchObject({
    status: "unanswered",
  });
  for (let n = 0; n < 50; n++) await owner.call("stock.adjust", receive(1)(`other-${n}`));

  // The same key again, as another window or an older Studio would send it.
  await owner.call("stock.adjust", receive(2)("delivery"));
  expect(await onShelf()).toBe(52);
  expect(await delivery.send("stock.adjust", receive(9), 9)).toMatchObject({
    status: "saved_earlier",
    typed: 2,
  });
  expect(await onShelf()).toBe(52);
  expect(await linesAbout(owner, "stock.adjust")).toHaveLength(51);

  expect(await delivery.send("stock.adjust", receive(7), 7)).toMatchObject({ status: "saved" });
  expect(await onShelf()).toBe(59);
});

it("saves only the corrected number if the first request never arrived", async () => {
  const { owner, client, connection } = await openBakery();
  const { receive, onShelf } = await makeScarf(owner);
  const delivery = decide<number>(client);
  connection.dropRequest("stock.adjust");
  expect(await delivery.send("stock.adjust", receive(2), 2)).toMatchObject({
    status: "unanswered",
  });
  expect(delivery.unanswered).toEqual([2]);
  expect(await delivery.send("stock.adjust", receive(9), 9)).toMatchObject({ status: "saved" });
  expect(await onShelf()).toBe(9);
  expect(delivery.unanswered).toEqual([]);
});

it("receives a delivery once when two windows send it together, and twice for two deliveries", async () => {
  const { owner, client, connection } = await openBakery();
  const { receive, onShelf } = await makeScarf(owner);
  const held = connection.holdReply("stock.adjust");
  const first = decide(client, "delivery").send("stock.adjust", receive(2));
  const release = await held;
  const second = decide(owner, "delivery").send("stock.adjust", receive(2));
  expect(await second).toMatchObject({ status: "saved" });
  release();
  expect(await first).toMatchObject({ status: "saved" });
  expect(await onShelf()).toBe(2);

  await decide(client).send("stock.adjust", receive(2));
  expect(await onShelf()).toBe(4);
});

it("leaves the number free for a retry after the shop refused it", async () => {
  const { owner, client } = await openBakery();
  const { id, receive, onShelf } = await makeScarf(owner);
  await owner.call("stock.adjust", receive(5)("start"));
  const broken = decide<number>(client);
  const damaged =
    (units: number) =>
    <Key extends string>(once: Key) => ({
      ...receive(units)(once),
      reason: "damaged" as const,
    });
  expect(await broken.send("stock.adjust", damaged(9), 9)).toMatchObject({
    status: "refused",
    refusal: { code: "condition" },
    isUnsure: false,
  });
  expect(await broken.send("stock.adjust", damaged(3), 3)).toMatchObject({ status: "saved" });
  expect(await onShelf()).toBe(2);
  const { items } = await owner.call("stock.history", { item: id, cursor: null });
  expect(items.map(({ units }) => units)).toEqual([-3, 5]);
});

/** Five scarves are there. Staff say that two are damaged, and the connection ends before that arrives. */
async function delayDamage() {
  const { owner, client, connection } = await openBakery();
  const { receive, onShelf } = await makeScarf(owner);
  await owner.call("stock.adjust", receive(5)("start"));
  const damaged =
    (units: number) =>
    <Key extends string>(once: Key) => ({ ...receive(units)(once), reason: "damaged" as const });
  const mine = decide<number>(client);
  const arrive = connection.delayRequest("stock.adjust");
  await mine.send("stock.adjust", damaged(2), 2);
  const correct = (units: number) => mine.send("stock.adjust", damaged(units), units);
  return { mine, arrive, correct, onShelf, connection };
}

it("stays unsure after a refusal, because the request before it can still arrive", async () => {
  const { mine, arrive, correct, onShelf } = await delayDamage();
  expect(await correct(9)).toMatchObject({
    status: "refused",
    refusal: { code: "condition" },
    isUnsure: true,
  });
  expect(mine.unanswered).toEqual([2]);
  expect(await onShelf()).toBe(5);
  expect(await (await arrive()).json()).toEqual({ ok: null });
  expect(await onShelf()).toBe(3);

  // The correction would fit now, and still isn't taken for more damage.
  expect(await correct(3)).toMatchObject({ status: "saved_earlier", typed: 2 });
  expect(await onShelf()).toBe(3);
  expect(mine.unanswered).toEqual([]);
});

it("refuses the delayed request when the correction was saved first", async () => {
  const { mine, arrive, correct, onShelf } = await delayDamage();
  expect(await correct(3)).toMatchObject({ status: "saved", typed: 3 });
  expect(await (await arrive()).json()).toMatchObject({
    refused: { code: "condition", earlier: "saved" },
  });
  expect(await onShelf()).toBe(2);
  expect(mine.unanswered).toEqual([]);
});

it("doesn't guess which of two submissions without an answer was saved", async () => {
  const { mine, arrive, correct, onShelf, connection } = await delayDamage();
  await correct(9);
  connection.dropRequest("stock.adjust");
  await correct(4);
  expect(mine.unanswered).toEqual([2, 4]);
  await arrive();
  const outcome = await correct(1);
  expect(outcome).toMatchObject({ status: "saved_earlier" });
  expect(outcome).not.toHaveProperty("typed");
  expect(await onShelf()).toBe(3);
});

it("sends again what was sent, and not what somebody has changed it to since", async () => {
  const { owner, client, connection } = await openBakery();
  const { receive, onShelf } = await makeScarf(owner);
  const lines = [...receive(2)("unused").lines];
  const typed = { lines };
  const delivery = decide<typeof typed>(client);
  connection.dropRequest("stock.adjust");
  await delivery.send("stock.adjust", (once) => ({ ...receive(0)(once), lines }), typed);
  const edit = (line: { units: number } | undefined) => {
    if (line) line.units = 9;
  };
  edit(lines[0]);
  edit(delivery.unanswered[0]?.lines[0]);
  expect(await delivery.settle()).toMatchObject({
    status: "saved",
    typed: { lines: [{ units: 2 }] },
  });
  expect(await onShelf()).toBe(2);
});

it("accepts a count that was saved, and asks for another one if a colleague counted first", async () => {
  const { owner, client, connection } = await openBakery();
  const { id, onShelf } = await makeScarf(owner);
  const revision = async () =>
    (await owner.call("stock.item", { item: id })).levels.find(
      ({ location }) => location === "main",
    )?.revision ?? 0;
  const count =
    (units: number, seen: number) =>
    <Key extends string>(once: Key) => ({
      once,
      item: id,
      location: "main",
      revision: seen,
      units,
      note: null,
    });
  const before = await revision();
  const mine = decide<number>(client);
  connection.loseReply("stock.count_level");
  await mine.send("stock.count_level", count(0, before), 0);
  await owner.call("stock.count_level", count(8, await revision())("theirs"));

  expect(await mine.settle()).toMatchObject({ status: "saved", typed: 0 });
  expect(await onShelf()).toBe(8);
  expect(await decide(client).send("stock.count_level", count(3, before))).toMatchObject({
    status: "refused",
    refusal: { code: "condition" },
  });
  expect(await onShelf()).toBe(8);
});

const leeds = {
  id: "leeds",
  name: "Leeds",
  address: {
    name: "Mira",
    phone: "07700 900123",
    line1: "1 Mill Street",
    line2: " Unit 13 ",
    city: "Leeds",
    region: "",
    postcode: "gb-ls11aa",
    country: "GB",
  },
  active: true,
  pickup: true,
  instructions: null,
  revision: 0,
};
const places = async (studio: Studio) =>
  (await studio.call("stock.locations", {})).filter(({ id }) => id === "leeds");

it("acknowledges a lost pickup address without touching what a colleague wrote since", async () => {
  const { owner, client, connection } = await openBakery();
  const mine = decide<string>(client);
  const save =
    (location: typeof leeds) =>
    <Key extends string>(once: Key) => ({ ...location, once });
  connection.loseReply("stock.save_location");
  await mine.send("stock.save_location", save(leeds), "first");
  const [created] = await places(owner);
  assert.isDefined(created);
  await owner.call("stock.save_location", { ...created, instructions: "Ring the bell" });

  expect(await mine.settle()).toMatchObject({
    status: "saved",
    value: { revision: 1, address: { line2: "Unit 13", postcode: "LS1 1AA" } },
  });
  connection.loseReply("stock.save_location");
  const [now] = await places(owner);
  assert.isDefined(now);
  const moved = { ...leeds, ...now, address: { ...leeds.address, line1: "2 Mill Street" } };
  const edited = { ...moved, revision: 2, instructions: null };
  await mine.send("stock.save_location", save(edited), "second");
  expect(
    await mine.send("stock.save_location", save({ ...edited, name: "Leeds mill" }), "third"),
  ).toMatchObject({ status: "saved_earlier", typed: "second" });
  expect(await places(owner)).toMatchObject([
    { name: "Leeds", revision: 3, address: { line1: "2 Mill Street", name: "Mira" } },
  ]);
  expect(await linesAbout(owner, "stock.save_location")).toHaveLength(3);
});

it("says nothing about a save to somebody who has lost access, and knows it again afterwards", async () => {
  const { owner } = await openBakery();
  const kit = await openAsColleague(owner, "Kit", "keeper");
  const { client, connection } = losing(kit);
  const mine = decide(client);
  connection.loseReply("stock.save_location");
  await mine.send("stock.save_location", (once) => ({ ...leeds, once }));
  const { members } = await owner.call("staff.list", {});
  const member = members.find(({ name }) => name === "Kit");
  assert.isDefined(member);
  const withCodes = await withApp(owner);
  const give = (role: string) => withCodes.call("staff.change_role", { id: member.id, role });
  await give("guest");
  const refused = await mine.settle();
  assert(refused?.status === "refused");
  expect(refused).toMatchObject({ refusal: { code: "not_allowed" }, isUnsure: true });
  expect(refused.refusal.earlier).toBeUndefined();

  await give("keeper");
  expect(await mine.settle()).toMatchObject({ status: "saved" });
  expect(await places(owner)).toMatchObject([{ revision: 1 }]);
});

const recipe = { collection: "recipes", id: "scones" };
async function writeScones(studio: Studio) {
  const write = (language: string, values: Record<string, Json>, revision: string | null) =>
    studio.call("content.save_draft", { ...recipe, language, values, seo: null, revision });
  const { revision } = await write(
    "en",
    { title: "Scones", slug: "scones", steps: [{ id: "mix", text: "Mix", minutes: 5 }] },
    null,
  );
  return write(
    "fr",
    { title: "Scones français", steps: [{ id: "mix", text: "Mélanger" }] },
    revision,
  );
}

it("opens the whole copy after a lost reply, with what a colleague has written in it", async () => {
  const { owner, client, connection } = await openBakery();
  const original = await writeScones(owner);
  await owner.call("content.publish", {
    ...recipe,
    languages: ["en", "fr"],
    revision: original.revision,
  });
  const { state } = await owner.call("content.open", recipe);
  assert.isOk(state);
  const mine = decide(client, "copy");
  const copy = <Key extends string>(key: Key) => ({
    ...recipe,
    revision: state.revision,
    copy: key,
  });
  connection.loseReply("content.copy");
  expect(await mine.send("content.copy", copy)).toMatchObject({ status: "unanswered" });

  const open = () => owner.call("content.open", { ...recipe, id: "copy" });
  const made = await open();
  expect(made.state).toMatchObject({ published: [], review: null, scheduled: null });
  expect(made.languages).toMatchObject([
    { language: "en", values: { title: "Scones", slug: null }, seo: { title: null } },
    { language: "fr", values: { title: "Scones français", note: null } },
  ]);
  const steps = made.languages.map(({ values }) => values["steps"]);
  expect(steps).toMatchObject([[{ text: "Mix", minutes: 5 }], [{ text: "Mélanger", minutes: 5 }]]);
  const ids = steps.map((list) => JSON.stringify(list).match(/"id":"([^"]+)"/u)?.[1]);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[0]).not.toBe("mix");

  await owner.call("content.save_draft", {
    ...recipe,
    id: "copy",
    language: "fr",
    values: { note: "Avec du thé" },
    seo: null,
    revision: made.state?.revision ?? null,
  });
  expect(await mine.settle()).toMatchObject({ status: "saved", value: { id: "copy" } });
  expect((await open()).languages[1]).toMatchObject({
    values: { title: "Scones français", note: "Avec du thé" },
  });
  const { items } = await owner.call("content.list", {
    collection: "recipes",
    language: "en",
    show: "all",
    ...listing,
  });
  expect(items).toHaveLength(2);
  expect(await linesAbout(owner, "content.copy")).toHaveLength(1);
});

it("copies no draft that somebody has changed since, and none under the key of another", async () => {
  const { owner } = await openBakery();
  const { revision } = await writeScones(owner);
  await owner.call("content.copy", { ...recipe, revision, copy: "first" });
  const later = await owner.call("content.save_draft", {
    ...recipe,
    language: "en",
    values: { title: "Cheese scones" },
    seo: null,
    revision,
  });
  const refusalOf = async (input: { revision: string; copy: string }) => {
    try {
      await owner.call("content.copy", { ...recipe, ...input });
    } catch (error) {
      if (error instanceof StaffRefusal) return error;
    }
    throw new Error("Expected a refusal.");
  };
  expect(await refusalOf({ revision, copy: "second" })).toMatchObject({
    code: "condition",
  });
  expect(await refusalOf({ revision: later.revision, copy: "first" })).toMatchObject({
    code: "condition",
    earlier: "saved",
  });
  // The ID of an entry that is no copy can't pass for one.
  expect(await refusalOf({ revision: later.revision, copy: "scones" })).toMatchObject({
    code: "condition",
  });
  expect((await owner.call("content.open", { ...recipe, id: "first" })).languages[0]).toMatchObject(
    {
      values: { title: "Scones" },
    },
  );
});

const readVariants = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      options: Schema.Array(Schema.Struct({ value: Schema.String })),
    }),
  ),
);

it("opens a lost copy of a product with the prices of its own new sizes", async () => {
  const { owner, client, connection } = await openBakery();
  const product = { collection: productsCollection, id: "mug" };
  const { revision } = await owner.call("content.save_draft", {
    ...product,
    language: "en",
    values: {
      title: "Mug",
      variants: [
        { id: "small", options: [{ id: "s", name: "Size", value: "S" }] },
        { id: "large", options: [{ id: "l", name: "Size", value: "L" }] },
      ],
    },
    seo: null,
    revision: null,
  });
  await setPrices(owner, "mug", { small: 900, large: 1400 });
  const mine = decide(client, "mug-copy");
  connection.loseReply("content.copy");
  const copy = <Key extends string>(key: Key) => ({ ...product, revision, copy: key });
  await mine.send("content.copy", copy);
  expect(await mine.send("content.copy", copy)).toMatchObject({ status: "saved" });
  const { languages } = await owner.call("content.open", { ...product, id: "mug-copy" });
  const sizes = readVariants(languages[0]?.values["variants"]);
  const prices = await owner.call("shop.prices", { products: ["mug-copy"] });
  const costs = new Map(prices.map(({ variant, price }) => [variant, price]));
  expect(sizes.map(({ id, options }) => [options[0]?.value, costs.get(id)])).toEqual([
    ["S", { $money: [900, "GBP"] }],
    ["L", { $money: [1400, "GBP"] }],
  ]);
  expect([...costs.keys()]).not.toContain("small");
});
