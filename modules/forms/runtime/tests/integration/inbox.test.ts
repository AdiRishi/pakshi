import type { Answers, FormDefinition } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { countReads, fill, open, type Site } from "../site.ts";

const definition: FormDefinition = {
  controls: ["text", "textarea", "number", "multiChoice", "choice", "checkbox"],
  locales: ["en", "fr"],
  required: {},
  initialQuestions: [
    { id: "receipt", label: "Notes", control: "textarea" },
    { id: "amount", label: "Adjustment", control: "number" },
    { id: '=a,"b"', label: "Opt in", control: "checkbox" },
    {
      id: "routes",
      label: "Routes",
      control: "multiChoice",
      options: ["bay,park", "ridge"],
      translations: { fr: { optionLabels: { ridge: "Crête" } } },
    },
  ],
};
const definitions = { trip: definition, other: definition };
const unlimited = { limiter: { limit: async () => ({ success: true }) } };

function send(site: Site, answers: Answers, form = "trip", revision = 1) {
  return site.accept(form, {
    revision,
    answers,
    locale: "fr",
    idempotencyKey: crypto.randomUUID(),
  });
}

/** Moves every submission into the past, so a new one is certainly newer. */
const age = (days: number) =>
  env.DB.prepare("UPDATE forms_submissions SET submitted_at = submitted_at - ? * 86400000")
    .bind(days)
    .run();
const receipts = (items: readonly { receipt: string }[]) => items.map(({ receipt }) => receipt);

it("shares read and archive marks between staff without losing concurrent changes", async () => {
  const site = await open({ definitions });
  const { staff } = site;
  const receipt = await send(site, { amount: 1 });
  expect(await staff("inbox", { status: "unread" })).toMatchObject({
    items: [{ receipt, read: false, archived: false }],
    unread: 1,
  });
  await Promise.all([
    staff("mark", { receipt, read: true }),
    staff("mark", { receipt, archived: true }),
  ]);
  expect(await staff("open", { receipt })).toMatchObject({ read: true, archived: true });
  expect(await staff("inbox", {})).toEqual({ items: [], unread: 0, nextCursor: null });
  await staff("mark", { receipt, read: false });
  expect(await staff("inbox", { status: "archived" })).toMatchObject({
    items: [{ receipt, read: false }],
    unread: 0,
  });
  await staff("mark", { receipt, archived: false });
  expect(await staff("unread", null)).toEqual({ unread: 1 });
  expect(await staff("mark", { receipt: "missing", read: true })).toEqual({ marked: false });
});

it("finds literal text in answers, receipts and form names, but not in question IDs", async () => {
  const site = await open({ definitions });
  const special = await send(site, { receipt: "O'Connor%_" });
  await send(site, { receipt: "plain" });
  await send(site, { receipt: "O'Connor%_" }, "other");
  const found = async (q: string, form?: string) =>
    receipts((await site.staff("inbox", { q, ...(form && { form }) })).items);
  expect(await found("%_", "trip")).toEqual([special]);
  expect(await found(" o'connor ", "trip")).toEqual([special]);
  expect(await found(special)).toEqual([special]);
  expect(await found("OTHER")).toHaveLength(1);
  expect(await found("amount")).toEqual([]);
});

it("continues from a cursor after that request is archived, deleted or followed by others", async () => {
  const site = await open({ definitions }, unlimited);
  const sent: string[] = [];
  for (let i = 0; i < 30; i++) sent.push(await send(site, { amount: i }));
  const first = await site.staff("inbox", {});
  if (!first.nextCursor) throw new Error("Missing cursor");
  await site.staff("mark", { receipt: first.nextCursor, archived: true });
  await age(1);
  await send(site, { amount: 99 });
  const rest = () => site.staff("inbox", { cursor: first.nextCursor ?? "" });
  const second = await rest();
  expect(second.nextCursor).toBeNull();
  expect(second.unread).toBe(30);
  await site.staff("delete", { receipt: first.nextCursor });
  expect((await rest()).items).toEqual(second.items);
  expect([...receipts(first.items), ...receipts(second.items)].sort()).toEqual(sent.sort());
});

const header = '"receipt","form","revision","locale","submittedAt","read","archived"';

it("exports a private CSV for a known form only, even without submissions", async () => {
  const { download } = await open({ definitions });
  expect((await download("export", { form: "missing" })).status).toBe(404);
  expect((await download("export", { form: "trip", cursor: "x" })).status).toBe(404);
  const response = await download("export", { form: "trip" });
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": 'attachment; filename="submissions.csv"',
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  expect(await response.text()).toBe(
    header + ',"answer.=a,""b""","answer.amount","answer.receipt","answer.routes"\r\n',
  );
});

it("keeps one CSV column for each question across revisions and disarms formulas", async () => {
  const site = await open({ definitions });
  const { staff } = site;
  const first = await send(site, {
    receipt: 'Café, "north"\r\nnext line',
    amount: -4.5,
    '=a,"b"': false,
    routes: ["ridge", "bay,park"],
  });
  await staff("mark", { receipt: first, read: true, archived: true });
  await staff("saveDraft", {
    form: "trip",
    version: 1,
    questions: [
      { id: "slot", label: "Time", control: "choice", options: ["pm"] },
      { id: "receipt", label: "Comments", control: "text" },
    ],
  });
  await staff("publish", { form: "trip", version: 2 });
  const second = await send(site, { receipt: " \t=1+1", slot: "pm" }, "trip", 2);
  await env.DB.batch([
    env.DB.prepare("UPDATE forms_submissions SET submitted_at=0 WHERE receipt=?").bind(first),
    env.DB.prepare("UPDATE forms_submissions SET submitted_at=1000 WHERE receipt=?").bind(second),
  ]);
  const response = await site.download("export", { form: "trip", status: "all" });
  expect(await response.text()).toBe(
    header +
      ',"answer.=a,""b""","answer.amount","answer.receipt","answer.routes","answer.slot"\r\n' +
      `"${second}","trip",2,"fr","1970-01-01T00:00:01.000Z",false,false,,,"' \t=1+1",,"pm"\r\n` +
      `"${first}","trip",1,"fr","1970-01-01T00:00:00.000Z",true,true,false,-4.5,"Café, ""north""\r\nnext line","[""ridge"",""bay,park""]",\r\n`,
  );
});

it("exports every match once, newest first, while staff delete some of them", async () => {
  const site = await open({ definitions }, unlimited);
  const answers = { receipt: "O'Connor%_" };
  const oldest = await send(site, answers);
  await age(1);
  const sent: string[] = [];
  for (let i = 0; i < 30; i++) sent.push(await send(site, answers));
  await send(site, answers, "other");
  await send(site, { receipt: "O'Connor!" });
  await site.staff("mark", { receipt: await send(site, answers), read: true });
  const query = { form: "trip", status: "unread", q: " o'connor%_ " } as const;
  const { items, nextCursor } = await site.staff("inbox", query);
  if (!nextCursor) throw new Error("Expected more than one page");

  const response = await site.download("export", query);
  let csv = "";
  let deleted = false;
  const decoder = new TextDecoder();
  for await (const chunk of response.body ?? []) {
    csv += decoder.decode(chunk, { stream: true });
    // The first page has arrived and the second has not been read yet.
    if (deleted || !csv.includes("O'Connor%_")) continue;
    await site.staff("delete", { receipt: nextCursor });
    await site.staff("delete", { receipt: oldest });
    deleted = true;
  }
  const exported = csv
    .trimEnd()
    .split("\r\n")
    .slice(1)
    .map((row) => JSON.parse(row.split(",")[0] ?? ""));
  expect(exported.slice(0, 25)).toEqual(receipts(items));
  expect(new Set(exported)).toEqual(new Set(sent));
  expect(exported).toHaveLength(sent.length);
});

it("shows each request its own filename, in the list and in an export", async () => {
  const photo = { id: "photo", label: "Photo", control: "file", accept: ["image/png"] } as const;
  const site = await open({
    definitions: {
      trip: {
        controls: ["file"],
        locales: ["fr"],
        required: {},
        initialQuestions: [{ ...photo, maxBytes: 100 }],
      },
      press: {
        controls: ["text"],
        locales: ["fr"],
        required: {},
        initialQuestions: [{ id: "photo", label: "Describe the photo", control: "text" }],
      },
    },
  });
  const png = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
  );
  async function sendPhoto(filename: string) {
    const guest = await site.issueGuest();
    const uploaded = await site.upload(
      "trip",
      { revision: 1, question: "photo", filename, type: "image/png", size: png.length },
      new Request("https://example.org/attachment", { method: "POST", body: png }),
      guest,
    );
    if (uploaded.status !== "uploaded") throw new Error(uploaded.status);
    return site.accept(
      "trip",
      {
        revision: 1,
        locale: "fr",
        idempotencyKey: filename,
        answers: { photo: uploaded.id },
      },
      guest,
    );
  }
  const ada = await sendPhoto("ada-passport.png");
  const bob = await sendPhoto("bob-medical.png");
  const cy = await send(site, {});
  const press = await send(site, { photo: "a sunset" }, "press");

  const { items } = await site.staff("inbox", {});
  expect(Object.fromEntries(items.map(({ receipt, answers }) => [receipt, answers]))).toEqual({
    [ada]: { photo: "ada-passport.png" },
    [bob]: { photo: "bob-medical.png" },
    [cy]: {},
    [press]: { photo: "a sunset" },
  });

  const exported = async (form: string) => {
    const lines = (await (await site.download("export", { form })).text()).trimEnd().split("\r\n");
    return Object.fromEntries(
      lines.slice(1).map((line) => [line.split(",")[0], line.split(",").at(-1)]),
    );
  };
  expect(await exported("trip")).toEqual({
    [`"${ada}"`]: '"ada-passport.png"',
    [`"${bob}"`]: '"bob-medical.png"',
    [`"${cy}"`]: "",
  });
  expect(await exported("press")).toEqual({ [`"${press}"`]: '"a sunset"' });
});

it("reads one page of unread requests without sorting all of them", async () => {
  const { db, rowsRead } = countReads();
  const { staff } = await open({ definitions }, { db });
  await fill("trip", 500);
  await rowsRead();
  await staff("unread", null);
  const count = await rowsRead();
  const { items, unread } = await staff("inbox", { status: "unread" });
  expect(items).toHaveLength(25);
  expect(unread).toBe(500);
  // The list also reads one row past the page and looks for each request's files and deliveries.
  expect((await rowsRead()) - count).toBeLessThan(200);
});
