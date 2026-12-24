import type { Answers, FormDefinition } from "@repo/forms-contract";
import { expect, it } from "vitest";

import { fill, open, type Site } from "../site.ts";

const definition: FormDefinition = {
  controls: ["textarea", "number", "checkbox"],
  required: {},
  initialQuestions: [
    { id: "notes", label: "Notes", control: "textarea" },
    { id: "amount", label: "Adjustment", control: "number" },
    { id: '=a,"b"', label: "Opt in", control: "checkbox" },
  ],
};
const definitions = { trip: definition, other: definition };

const send = (site: Site, answers: Answers, form = "trip", revision = 1) =>
  site.accept(form, { revision, answers, idempotencyKey: crypto.randomUUID() });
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
  expect(await staff("inbox", {})).toMatchObject({ items: [], unread: 0 });
  expect(await staff("inbox", { status: "archived" })).toMatchObject({
    items: [{ receipt, read: true, archived: true }],
  });
});

it("finds requests by the literal text of an answer and by form", async () => {
  const site = await open({ definitions });
  const special = await send(site, { notes: "O'Connor%_" });
  await send(site, { notes: "plain" });
  await send(site, { notes: "O'Connor%_" }, "other");
  const { items } = await site.staff("inbox", { q: " o'connor%_ ", form: "trip" });
  expect(receipts(items)).toEqual([special]);
});

it("lists and exports every request once across pages", async () => {
  const site = await open({ definitions });
  await fill("trip", 30);
  const first = await site.staff("inbox", {});
  if (!first.nextCursor) throw new Error("Expected more than one page.");
  const second = await site.staff("inbox", { cursor: first.nextCursor });
  const listed = receipts([...first.items, ...second.items]);
  expect(new Set(listed).size).toBe(30);
  const csv = await (await site.download("export", { form: "trip" })).text();
  const exported = csv
    .trimEnd()
    .split("\r\n")
    .slice(1)
    .map((row) => JSON.parse(row.split(",")[0] ?? ""));
  expect(exported).toEqual(listed);
});

it("keeps one CSV column for each question across revisions and disarms formulas", async () => {
  const site = await open({ definitions });
  const { staff } = site;
  const first = await send(site, {
    notes: 'Café, "north"\r\nnext line',
    amount: -4.5,
    '=a,"b"': false,
  });
  await staff("saveDraft", {
    form: "trip",
    version: 1,
    questions: [{ id: "slot", label: "Time", control: "textarea" }],
  });
  await staff("publish", { form: "trip", version: 2 });
  const second = await send(site, { slot: " \t=1+1" }, "trip", 2);
  const response = await site.download("export", { form: "trip" });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const [header, ...rows] = (await response.text()).split(/\r\n(?="|$)/u);
  expect(header).toMatch(/,"answer\.=a,""b""","answer\.amount","answer\.notes","answer\.slot"$/u);
  const answers = (receipt: string) =>
    rows.find((row) => row.startsWith(`"${receipt}"`))?.split(",false,false,")[1];
  expect(answers(first)).toBe('false,-4.5,"Café, ""north""\r\nnext line",');
  expect(answers(second)).toBe(`,,,"' \t=1+1"`);
});
