import { assert, beforeEach, expect, it } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections } from "../site.ts";

beforeEach(forgetJobs);

const name = { type: "text", required: true } as const;

it("publishes, reads and filters every kind of field", async () => {
  const collections = {
    leaders: { fields: { name } },
    walks: {
      fields: {
        name,
        places: { type: "integer" },
        distance: { type: "number" },
        dogs: { type: "boolean" },
        day: { type: "date" },
        startsAt: { type: "datetime" },
        level: { type: "select", options: ["easy", "steep"] },
        price: { type: "money", currency: "GBP" },
        photo: { type: "media" },
        leader: { type: "reference", collection: "leaders" },
        bring: { type: "list", of: { type: "text" } },
        route: { type: "group", fields: { start: name } },
        body: { type: "blocks", blocks: { stop: { name } } },
        notes: { type: "richText" },
      },
    },
  } as const satisfies Collections;
  const site = await open(collections);
  const leader = await publishNew(site, "leaders", { name: "Ada" });
  const data = {
    name: "Harbour Loop",
    places: 12,
    distance: 4.5,
    dogs: false,
    day: "2027-03-06",
    startsAt: "2027-03-06T09:30:00.000Z",
    level: "easy",
    price: 1250,
    photo: await site.upload(),
    leader: leader.id,
    bring: ["Boots", "Water"],
    route: { start: "Quay" },
    body: [{ id: "bench", type: "stop", data: { name: "Bench" } }],
    notes: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Go" }] }],
    },
  };
  const live = await publishNew(site, "walks", data);
  expect(live.data).toEqual(data);
  const { leader: _leader, ...rest } = data;
  const shown = { ...rest, leaderId: leader.id };
  expect((await site.get("walks", live.id))?.data).toEqual(shown);
  const { places, dogs, startsAt, level, photo } = data;
  for (const where of [
    { places },
    { distance: { gte: 4, lte: 5 } },
    { dogs },
    { day: { gte: "2027-03-01" } },
    { startsAt },
    { level },
    { price: { lte: 1250 } },
    { photo },
  ])
    expect((await site.list("walks", { where })).items).toHaveLength(1);
  expect((await site.list("walks", { where: { dogs: true } })).items).toEqual([]);
});

it("keeps the default that entries got with a required field when a later release changes it", async () => {
  const status = (preset: string) =>
    ({ type: "select", options: ["open", "full"], required: true, default: preset }) as const;
  const site = await open({ walks: { fields: { name } } });
  const live = await publishNew(site, "walks", { name: "Pier" });
  await open({ walks: { fields: { name, status: status("open") } } });
  const next = await open({ walks: { fields: { name, status: status("full") } } });
  expect((await next.get("walks", live.id))?.data).toEqual({ name: "Pier", status: "open" });
  expect((await next.draft("walks", live.id))?.data).toEqual({ name: "Pier", status: "open" });
  const added = await saved(next.code.save("walks", { locale: "en", values: { name: "Quay" } }));
  expect(added.data).toEqual({ name: "Quay", status: "full" });
});

it("lets only site code change a field that staff read", async () => {
  const reference = { type: "text", readOnly: true } as const;
  const site = await open({ walks: { fields: { name, reference } } });
  const first = await saved(
    site.code.save("walks", { locale: "en", values: { name: "Pier", reference: "W-1" } }),
  );
  const forged = { name: "Pier", reference: "W-2" };
  expect(await site.save("walks", { ...first, data: forged })).toEqual({
    status: "invalid",
    errors: { reference: "readOnly" },
  });
  const edited = await saved(site.save("walks", { ...first, data: { name: "Quay" } }));
  expect(edited.data).toEqual({ name: "Quay", reference: "W-1" });
  const target = { id: edited.id, version: edited.version };
  const corrected = await saved(
    site.code.save("walks", { locale: "en", target, values: { reference: "W-3" } }),
  );
  const oldest = (await site.history("walks", first.id)).at(-1);
  assert(oldest);
  const restored = await saved(site.restore("walks", { ...corrected, revision: oldest.id }));
  expect(restored.data).toEqual({ name: "Pier", reference: "W-3" });
});
