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

const booking = {
  name,
  status: { type: "select", options: ["open", "full"], required: true, default: "open" },
  places: { type: "integer", default: 12 },
  reference: { type: "text", readOnly: true, default: "none" },
} as const;

it("fills a new entry from its defaults and leaves an answer of nothing alone", async () => {
  const site = await open({ walks: { fields: booking } });
  const imported = await saved(site.code.save("walks", { locale: "en", values: { name: "Pier" } }));
  expect(imported.data).toEqual({ name: "Pier", status: "open", places: 12, reference: "none" });
  const values = { name: "Quay", places: null, status: "full" };
  const chosen = await saved(site.code.save("walks", { locale: "en", values }));
  expect(chosen.data).toEqual({ name: "Quay", status: "full", reference: "none" });
  const written = await saved(site.save("walks", { locale: "en", data: { name: "Cove" } }));
  expect(written.data).toEqual({ name: "Cove", status: "open", reference: "none" });
});

it("gives entries from before a required field its default, live and in the draft", async () => {
  const site = await open({ walks: { fields: { name } } });
  const live = await publishNew(site, "walks", { name: "Pier" });
  const next = await open({ walks: { fields: booking } });
  expect((await next.get("walks", live.id))?.data).toEqual({ name: "Pier", status: "open" });
  const draft = await next.draft("walks", live.id);
  assert(draft);
  expect(draft.data).toEqual({ name: "Pier", status: "open" });
  await saved(next.publish("walks", draft));
  expect((await next.list("walks", { where: { status: "open" } })).items).toHaveLength(1);
});

it("shows no unpublished changes in a live entry that lacks a stored default", async () => {
  const older = await open({ walks: { fields: { name } } });
  const next = await open({ walks: { fields: booking } });
  // The old release publishes this one just before the switch.
  const { id } = await publishNew(older, "walks", { name: "Pier" });
  const draft = await next.draft("walks", id);
  expect(draft?.data).toEqual({ name: "Pier", status: "open" });
  expect(draft?.live?.data).toEqual(draft?.data);
});

it("keeps the default that entries were written with when a later release changes it", async () => {
  const site = await open({ walks: { fields: { name } } });
  const live = await publishNew(site, "walks", { name: "Pier" });
  await open({ walks: { fields: booking } });
  const status = { ...booking.status, default: "full" } as const;
  const next = await open({ walks: { fields: { ...booking, status } } });
  expect((await next.get("walks", live.id))?.data).toMatchObject({ status: "open" });
  expect((await next.draft("walks", live.id))?.data).toMatchObject({ status: "open" });
  const added = await saved(next.code.save("walks", { locale: "en", values: { name: "Quay" } }));
  expect(added.data).toMatchObject({ status: "full" });
  const filter = { where: { status: "open" } };
  expect((await next.list("walks", filter)).items.map(({ id }) => id)).toEqual([live.id]);
});

it("lets only site code change a field that staff read", async () => {
  const site = await open({ walks: { fields: booking } });
  const first = await saved(
    site.code.save("walks", { locale: "en", values: { name: "Pier", reference: "W-1" } }),
  );
  const data = { name: "Pier", reference: "W-2" };
  expect(await site.save("walks", { ...first, data })).toEqual({
    status: "invalid",
    errors: { reference: "readOnly" },
  });
  const edited = await saved(site.save("walks", { ...first, data: { name: "Quay" } }));
  expect(edited.data).toMatchObject({ name: "Quay", reference: "W-1" });
  const { id, version } = edited;
  const corrected = await saved(
    site.code.save("walks", {
      locale: "en",
      target: { id, version },
      values: { reference: "W-3" },
    }),
  );
  const history = await site.history("walks", id);
  const oldest = history.at(-1);
  assert(oldest);
  const restored = await saved(site.restore("walks", { ...corrected, revision: oldest.id }));
  expect(restored.data).toMatchObject({ name: "Pier", reference: "W-3" });
  const cleared = await saved(
    site.code.save("walks", {
      locale: "en",
      target: { id, version: restored.version },
      values: { reference: null },
    }),
  );
  const last = await saved(site.restore("walks", { ...cleared, revision: oldest.id }));
  expect(last.data).not.toHaveProperty("reference");
});
