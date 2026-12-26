import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  askAsSite,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";

const site = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  roles: {
    helper: { label: "Front desk", can: ["people.edit"] },
    privacy: { label: "Privacy", can: ["people.export"] },
  },
  collections: {
    lessons: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        topic: { kind: "text" },
        scan: { kind: "file", private: true, optional: true },
        tutorId: { kind: "account", optional: true },
        contact: { kind: "text", format: "email", optional: true },
        link: { kind: "privateLink", path: "/lesson/$token" },
      },
    },
    enquiries: {
      made: "form",
      fields: {
        email: { kind: "text", format: "email" },
        question: { kind: "text", private: true },
      },
    },
  },
  handlers: {
    events: [{ event: "form.submitted", name: "broken" }],
    actions: [],
    jobs: [],
    reports: [],
    workflows: [],
  },
});

const email = "mira@home.example";
async function openDesk() {
  await openSite(site);
  const owner = await openAsOwner();
  const { id, version } = await owner.call("accounts.create", {
    person: { name: "Mira", email },
    invite: false,
  });
  return { owner, id, version };
}

it("gives only the person’s own records to someone allowed to download them", async () => {
  const { owner, id, version } = await openDesk();
  const desk = await openAsColleague(owner, "Neel", "helper");
  const privacy = await openAsColleague(owner, "Jo", "privacy");
  await expect(desk.call("accounts.copy", { id, version })).rejects.toMatchObject({
    code: "not_allowed",
  });
  const { id: tutor } = await owner.call("accounts.create", {
    person: { name: "Asha", email: "mira+asha@home.example" },
    invite: false,
  });
  const add = (id: string, accountId: string, topic: string) =>
    owner.call("records.create", {
      collection: "lessons",
      id,
      values: { accountId, topic, tutorId: tutor, contact: "asha@school.example" },
    });
  await add("first", id, "Breathing");
  await add("second", tutor, "Other lesson");
  const { data } = await privacy.call("accounts.copy", { id, version });
  expect(data).toMatchObject({
    person: { name: "Mira", email },
    records: { lessons: [{ fields: { topic: "Breathing" } }] },
  });
  expect(JSON.stringify(data)).not.toContain(tutor);
  expect(JSON.stringify(data)).not.toMatch(/asha|other lesson|\$link|token|Neel/iu);
});

it("cancels queued mail to the erased person but keeps a second contact’s mail", async () => {
  const { owner, id } = await openDesk();
  const contact = "teacher@home.example";
  await owner.call("records.create", {
    collection: "lessons",
    id: "today",
    values: { accountId: id, topic: "Rhythm", contact },
  });
  for (const to of [email, contact]) {
    await askAsSite(
      "email.send",
      {
        to,
        subject: "Lesson reminder",
        text: "Bring your notebook.",
        replyTo: null,
        unsubscribe: null,
        once: null,
        secret: false,
      },
      null,
    );
  }
  await owner.call("accounts.delete", { id });
  await settle();
  const sent = (await readEmails()).filter(({ subject }) => subject === "Lesson reminder");
  expect(sent.map(({ to }) => to)).toEqual([contact]);
});

it("erases form answers and the copy waiting for a failed handler, without touching other senders", async () => {
  const { owner, id, version } = await openDesk();
  for (const [address, question] of [
    [email, "Private question"],
    ["tom@home.example", "Other question"],
  ] as const) {
    const body = new FormData();
    body.set("pakshi.waited", "60000");
    body.set("email", address);
    body.set("question", question);
    await onSite("/pakshi/forms/enquiries", { method: "POST", body });
  }
  await settle();
  const copy = await owner.call("accounts.copy", { id, version });
  expect(copy.data).toMatchObject({
    records: { enquiries: [{ fields: { question: "Private question" } }] },
  });
  expect(JSON.stringify(copy)).not.toContain("Other question");
  const pending = () => rows("SELECT payload FROM pakshi_jobs WHERE name = 'site.run'");
  expect(JSON.stringify(await pending())).toContain("Private question");
  await owner.call("accounts.delete", { id, version });
  expect(JSON.stringify(await pending())).toContain("Other question");
  for (const table of [
    "records_enquiries",
    "pakshi_jobs",
    "pakshi_jobs_failed",
    "pakshi_activity",
  ]) {
    expect(JSON.stringify(await rows(`SELECT * FROM ${table}`))).not.toMatch(
      /private question|mira@home/iu,
    );
  }
});

it("includes all 5,000 orders and their lines without exposing any order link", async () => {
  const { owner, id, version } = await openDesk();
  await rows(
    `WITH RECURSIVE orders(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM orders WHERE n<5000)
    INSERT INTO shop_orders (id, secret, link, number, status, language, return_to, came_from,
      name, email, person_id, currency, fulfilment_state, updated_at, placed_at, paid_at)
    SELECT 'order-'||n, 'secret-'||n, 'private-'||n, n, 'placed', 'en', '/', '/',
      'Mira', ?, ?, 'GBP', 'delivered', n, n, n FROM orders`,
    email,
    id,
  );
  await rows(`INSERT INTO shop_order_lines (id, order_id, position, kind, title, options, note,
      quantity, price, amount, discount, value, taxes, unbilled_value, unbilled_taxes)
    SELECT 'line-'||number, id, 0, 'item', 'Songbook', '{}', '', 1, 1250, 1250, 0, 1250, '[]', 1250, '[]'
    FROM shop_orders`);
  const { data } = await owner.call("accounts.copy", { id, version });
  expect(data).toHaveProperty("shop.orders.length", 5000);
  expect(data).toHaveProperty("shop.orders.4999.lines.0.title", "Songbook");
  expect(JSON.stringify(data)).not.toMatch(/secret-|private-/u);
});

it("includes a private attachment from a retired collection and removes it before a rollback", async () => {
  const { owner, id, version } = await openDesk();
  await owner.call(
    "records.create",
    {
      collection: "lessons",
      id: "old",
      values: { accountId: id, topic: "Hearing", scan: { $file: 0 } },
    },
    { files: [new File(["%PDF-1.4"], "hearing.pdf", { type: "application/pdf" })] },
  );
  await openSite({ ...site, collections: {} });
  const copy = await owner.call("accounts.copy", { id, version });
  expect(copy.files).toMatchObject([{ name: "hearing.pdf", type: "application/pdf" }]);
  expect(JSON.stringify(copy.data)).not.toContain("proof=");
  await owner.call("accounts.delete", { id, version });
  await openSite(site);
  await expect(
    owner.call("records.open", { collection: "lessons", id: "old" }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await rows("SELECT name FROM files WHERE name = 'hearing.pdf'")).toEqual([]);
});
