import type { Fields } from "@repo/content-contract";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { forgetJobs, open, publishNew, saved } from "../site.ts";

const title = { type: "text", localized: true, required: true } as const;
const text = { type: "text" } as const;
const number = { type: "number" } as const;

beforeEach(forgetJobs);
afterEach(() => vi.useRealTimers());

const walks = (fields: Fields, hides = false) => open({ walks: { fields } }, { hides });
/** Goes back to a release that lacks some fields. */
const earlier = (fields: Fields) => walks(fields, true);

it("keeps the draft, live value and history of a field that a release renames", async () => {
  const original = await walks({ meetingPoint: text });
  const live = await publishNew(original, "walks", { meetingPoint: "Clock tower" });
  const renamed = await walks({ startLocation: { ...text, key: "meetingPoint" } });
  const current = await renamed.draft("walks", live.id);
  assert(current);
  expect(current).toMatchObject({
    data: { startLocation: "Clock tower" },
    live: { data: { startLocation: "Clock tower" } },
  });
  const edited = await saved(
    renamed.save("walks", { ...current, data: { startLocation: "Pier" } }),
  );
  await saved(renamed.publish("walks", edited));
  // The old release still serves visitors for a moment.
  expect((await original.get("walks", live.id))?.data).toEqual({ meetingPoint: "Pier" });
  expect((await renamed.history("walks", live.id)).at(-1)?.data).toEqual({
    startLocation: "Clock tower",
  });
});

const details = (parts: Fields) =>
  ({
    title,
    route: { type: "group", fields: { start: text, ...parts } },
    body: { type: "blocks", blocks: { stop: { name: text, ...parts } } },
  }) as const;
const everything = { ...details({ note: text }), distance: number } as const;

it("gives back every value that a rollback hid, after edits by the earlier release", async () => {
  const full = await walks(everything);
  const live = await publishNew(full, "walks", {
    title: "Pier",
    distance: 5,
    route: { start: "Quay", note: "Steep" },
    body: [
      { type: "stop", data: { name: "Bench", note: "Shade" } },
      { type: "stop", data: { name: "Kiosk", note: "Tea" } },
    ],
  });
  await saved(full.save("walks", { ...live, data: { ...live.data, distance: 9 } }));

  const limited = await earlier(details({}));
  const draft = await limited.draft("walks", live.id);
  assert(draft && Array.isArray(draft.data.body));
  expect(JSON.stringify(draft)).not.toMatch(/distance|Steep|Shade/u);
  const [bench, kiosk] = draft.data.body;
  const body = [kiosk, { type: "stop", data: { name: "Gate" } }, bench];
  const edit = await saved(
    limited.save("walks", { ...draft, data: { ...draft.data, title: "Harbour", body } }),
  );
  await saved(limited.publish("walks", edit));

  const again = await (await walks(everything)).draft("walks", live.id);
  const expected = {
    title: "Harbour",
    route: { start: "Quay", note: "Steep" },
    body: [
      { data: { name: "Kiosk", note: "Tea" } },
      { data: { name: "Gate" } },
      { data: { name: "Bench", note: "Shade" } },
    ],
  };
  expect(again?.data).toMatchObject({ ...expected, distance: 9 });
  expect(again?.live?.data).toMatchObject({ ...expected, distance: 5 });
});

it("publishes what staff scheduled, also the values that a rollback hides before it is due", async () => {
  const full = await walks(everything);
  const live = await publishNew(full, "walks", { title: "Pier", distance: 5 });
  const reviewed = { title: "Pier", distance: 8, route: { start: "Quay", note: "Resurfaced" } };
  const edit = await saved(full.save("walks", { ...live, data: reviewed }));
  const at = Date.now() + 60_000;
  await saved(full.schedule("walks", { ...edit, at }));
  const limited = await earlier(details({}));
  vi.setSystemTime(at);
  await limited.minute();
  expect((await full.get("walks", live.id))?.data).toMatchObject(reviewed);
});

it("stops a release whose fields would lose or misread stored values", async () => {
  const length = { type: "select", options: ["short", "long"] } as const;
  const fields = { ...everything, length };
  const original = await walks(fields);
  const data = {
    title: "Pier",
    distance: 5,
    length: "long",
    body: [{ type: "stop", data: { note: "Shade" } }],
  };
  await saved(original.save("walks", { locale: "en", data }));
  const { distance: _distance, ...without } = fields;
  const refusals: readonly (readonly [Fields, RegExp])[] = [
    [without, /walks\.distance disappeared.*: 1.*key: "distance"/u],
    [{ ...fields, ...details({}) }, /walks\.body\.stop\.note disappeared.*: 1/u],
    [{ ...fields, distance: { type: "boolean" } }, /walks\.distance .*number values/u],
    [{ ...fields, title: { ...title, localized: false } }, /walks\.title cannot stop having/u],
    [
      { ...fields, length: { type: "select", options: ["short"] } },
      /walks\.length no longer accepts every stored value.*: 1/u,
    ],
    [
      { ...fields, distance: { ...number, max: 4 } },
      /walks\.distance no longer accepts every stored value.*: 1/u,
    ],
  ];
  for (const [changed, message] of refusals) await expect(walks(changed)).rejects.toThrow(message);
  await expect(open({ trails: { fields: { title } } })).rejects.toThrow(
    /collection walks disappeared.*: 1/u,
  );
});

it("adds a unique or required rule only once the live entries follow it", async () => {
  const original = await walks({ slug: text });
  const first = await publishNew(original, "walks", { slug: "loop" });
  const second = await publishNew(original, "walks", { slug: "loop" });
  const unique = { slug: { ...text, unique: true } } as const;
  const required = { slug: { ...text, required: true } } as const;
  await expect(walks(unique)).rejects.toThrow(/walks allows one record per slug.*once: 1/u);
  const emptied = await saved(original.save("walks", { ...first, data: {} }));
  await saved(original.publish("walks", emptied));
  await expect(walks(required)).rejects.toThrow(/walks\.slug is required.*: 1/u);
  await walks(unique);
  expect((await original.get("walks", second.id))?.data).toEqual({ slug: "loop" });
});

it("keeps published pages when the site changes its languages", async () => {
  const collections = { walks: { fields: { title } } };
  const site = await walks({ title });
  const pier = await publishNew(site, "walks", { title: "Pier" });
  const french = { defaultLocale: "fr", live: site.options };
  await expect(open(collections, french)).rejects.toThrow(
    'Published entries without a "fr" version: 1.',
  );
  const draft = await site.draft("walks", pier.id, "fr");
  assert(draft);
  const quai = await saved(site.save("walks", { ...draft, data: { title: "Quai" } }));
  await saved(site.publish("walks", quai));
  const translated = await open(collections, french);
  expect((await translated.list("walks")).items).toMatchObject([{ data: { title: "Quai" } }]);
  await expect(open(collections, { ...french, locales: ["fr"] })).rejects.toThrow(
    'The site no longer has the language "en". Published translations in it: 1.',
  );
});

it("cancels a schedule that lacks a value the site now requires, and says why", async () => {
  const older = await walks({ title });
  const at = Date.now() + 60_000;
  const planned = await saved(older.save("walks", { locale: "en", data: { title: "Pier" } }));
  await saved(older.schedule("walks", { ...planned, at }));
  const next = await walks({ title, distance: { ...number, required: true } });
  vi.setSystemTime(at);
  await next.minute();
  expect(await next.get("walks", planned.id)).toBeNull();
  expect((await next.history("walks", planned.id))[0]).toMatchObject({
    action: "cancel",
    problems: { distance: "required" },
  });
});
