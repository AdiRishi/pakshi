import type { FormDefinition } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { beforeWrite, countReads, fill, open, rows, type Site } from "../site.ts";

const definition: FormDefinition = {
  controls: ["text"],
  required: {},
  initialQuestions: [{ id: "name", label: "Name", control: "text" }],
};
const definitions = { trip: definition, other: definition };
const unlimited = { limiter: { limit: async () => ({ success: true }) } };
const input = { revision: 1, idempotencyKey: "once", answers: { name: "Ada" } };

const age = (days: number) =>
  env.DB.prepare("UPDATE forms_submissions SET submitted_at = submitted_at - ? * 86400000")
    .bind(days)
    .run();
const kept = async (site: Site) =>
  (await site.staff("inbox", { status: "all" })).items.map(({ receipt }) => receipt);

it("erases every request older than its form's period and leaves other forms alone", async () => {
  const site = await open({ definitions }, unlimited);
  const { staff } = site;
  for (let i = 0; i < 27; i++) await site.accept("trip", { ...input, idempotencyKey: String(i) });
  const other = await site.accept("other", input);
  await age(90);
  const recent = await site.accept("trip", { ...input, idempotencyKey: "recent" });
  await site.runSchedule();
  expect(await rows("SELECT * FROM forms_tombstones")).toEqual([]);

  await staff("setRetention", { form: "trip", days: 365, previous: null });
  await site.runSchedule();
  expect(await rows("SELECT * FROM forms_tombstones")).toEqual([]);
  await staff("setRetention", { form: "trip", days: 90, previous: 365 });
  expect(await staff("retention", { form: "trip" })).toEqual({ days: 90 });
  expect(await site.runSchedule()).toEqual([]);
  expect((await kept(site)).sort()).toEqual([other, recent].sort());
  expect(await rows("SELECT * FROM forms_tombstones")).toHaveLength(27);
  expect(await site.submit("trip", { ...input, idempotencyKey: "3" })).toMatchObject({
    status: "accepted",
  });
  expect(await kept(site)).toHaveLength(2);
});

it("ignores a change based on a period that another member has replaced", async () => {
  const { staff } = await open({ definitions });
  const change = (days: 30 | 90 | null, previous: 30 | null) =>
    staff("setRetention", { form: "trip", days, previous });
  expect(await change(30, null)).toEqual({ saved: true });
  expect(await change(null, 30)).toEqual({ saved: true });
  expect(await change(90, 30)).toEqual({ saved: false });
  expect(await staff("retention", { form: "trip" })).toEqual({ days: null });
  expect(await staff("retention", { form: "missing" })).toBeNull();
  expect(await staff("setRetention", { form: "missing", days: 30, previous: null })).toEqual({
    saved: false,
  });
});

it("does not read requests that are not due", async () => {
  const { db, rowsRead } = countReads();
  const site = await open({ definitions }, { db });
  await fill("trip", 500);
  await rowsRead();
  await site.runSchedule();
  expect(await rowsRead()).toBeLessThan(20);
  await site.staff("setRetention", { form: "trip", days: 365, previous: null });
  await site.runSchedule();
  expect(await rowsRead()).toBeLessThan(20);
});

it("spares a request when staff turn deletion off just before it commits", async () => {
  const site = await open({ definitions });
  const receipt = await site.accept("trip", input);
  await site.staff("setRetention", { form: "trip", days: 30, previous: null });
  await age(31);
  const db = beforeWrite("forms_tombstones", () =>
    site.staff("setRetention", { form: "trip", days: null, previous: 30 }),
  );
  const scheduler = await open({ definitions }, { db });
  expect(await scheduler.runSchedule()).toEqual([]);
  expect(await kept(site)).toEqual([receipt]);
});

const files: FormDefinition = {
  controls: ["file"],
  required: {},
  initialQuestions: [
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: 100 },
  ],
};

async function sendPhoto(site: Site) {
  const photo = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
  );
  const request = new Request("https://example.org", { method: "POST", body: photo });
  const details = { filename: "a.png", type: "image/png", size: photo.length } as const;
  const upload = await site.upload("trip", { revision: 1, question: "photo", ...details }, request);
  if (upload.status !== "uploaded") throw new Error(upload.status);
  const answers = { photo: upload.id };
  return { answers, receipt: await site.accept("trip", { ...input, answers }) };
}
const storedFiles = async () => (await env.FILES.list()).objects;

it("deletes a file right after its request, and tries again if the bucket is down", async () => {
  let outages = 1;
  const site = await open(
    { definitions: { trip: files } },
    {
      files: {
        put: env.FILES.put.bind(env.FILES),
        get: env.FILES.get.bind(env.FILES),
        async delete(keys: string | string[]) {
          if (outages-- > 0) throw new Error("The bucket is down.");
          await env.FILES.delete(keys);
        },
      },
    },
  );
  const { receipt, answers } = await sendPhoto(site);
  await site.staff("delete", { receipt });
  expect((await site.download("attachment", { receipt, question: "photo" })).status).toBe(404);
  expect(await site.submit("trip", { ...input, idempotencyKey: "again", answers })).toEqual({
    status: "invalid",
    errors: { photo: "file" },
  });
  expect(await storedFiles()).toHaveLength(1);
  await site.deliver();
  expect(await storedFiles()).toEqual([]);
});

it.each([false, true])(
  "deletes the files of requests past their period on schedule (preview: %s)",
  async (preview) => {
    const site = await open({ definitions: { trip: files } }, { preview });
    await sendPhoto(site);
    await site.staff("setRetention", { form: "trip", days: 30, previous: null });
    await age(31);
    await site.passTime();
    expect(await kept(site)).toEqual([]);
    expect(await storedFiles()).toEqual([]);
  },
);
