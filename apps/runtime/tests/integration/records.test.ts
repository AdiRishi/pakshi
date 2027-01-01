import type { SiteDefinition } from "@repo/definition";
import { createStaffClient } from "@repo/staff-client";
import { assert, expect, it } from "vitest";

import {
  askAsSite,
  handlersSeen,
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";

const desk: SiteDefinition = siteOf({
  collections: {
    hours: { made: "records", fields: { starts: { kind: "datetime" }, room: { kind: "number" } } },
    classes: { made: "content", fields: { title: { kind: "text" } } },
    bookings: {
      made: "records",
      fields: {
        name: { kind: "text" },
        day: { kind: "date" },
        paid: { kind: "money", currency: "GBP" },
        classId: { kind: "reference", to: "classes", optional: true },
        source: { kind: "text", staff: "read", default: "Studio" },
      },
      capacity: [{ max: 2, per: ["day"] }],
    },
    referrals: {
      made: "records",
      label: "Families",
      fields: {
        family: { kind: "text" },
        status: {
          kind: "select",
          options: ["New", "Needs a yes", "Yes", "No"],
          default: "Needs a yes",
        },
      },
      todo: { status: "Needs a yes" },
    },
    votes: { made: "records", fields: { vote: { kind: "text" } }, staff: "read" },
    visits: {
      made: "records",
      label: "Visits",
      fields: {
        family: { kind: "text" },
        // What a social worker told the site, which the desk must not read.
        concern: { kind: "text", staff: "hidden", optional: true },
      },
    },
    secrets: { made: "records", fields: { token: { kind: "text" } }, staff: "hidden" },
    enquiries: {
      made: "form",
      label: "Enquiries",
      fields: {
        name: { kind: "text", label: "Your name" },
        email: { kind: "text", format: "email" },
        people: { kind: "number", min: 1, optional: true },
        arrives: { kind: "datetime", optional: true },
        photo: { kind: "image", optional: true },
        // What the visitor tells the site alone, such as why they need help.
        reason: { kind: "text", staff: "hidden", optional: true },
      },
      staffQuestions: true,
      notify: ["desk@site.example", "not an address"],
    },
  },
  handlers: {
    events: [],
    jobs: [],
    workflows: [],
    actions: [
      // SQLite in an object joins at most five SELECTs, and nothing says how many buttons a site can have.
      ...["one", "two", "three", "four", "five"].map((name) => ({
        collection: "bookings",
        name,
        label: name,
        needs: "bookings.edit" as const,
        when: { name: "Many" },
        input: {},
      })),
      {
        collection: "bookings",
        name: "confirm",
        label: "Confirm",
        needs: "bookings.edit",
        when: { day: { gte: "2027-01-01" } },
        input: { day: { kind: "date" } },
      },
      {
        collection: "visits",
        name: "tell",
        label: "Tell the desk",
        needs: "visits.edit",
        when: { concern: { not: null } },
        input: {},
      },
    ],
    reports: [
      {
        name: "busy",
        label: "Busy days",
        needs: "bookings.read",
        columns: { day: { kind: "date" }, people: { kind: "number" } },
      },
    ],
  },
});

const book = (studio: Studio, name: string, day = "2027-03-01") =>
  studio.call("records.create", {
    collection: "bookings",
    id: crypto.randomUUID(),
    values: { name, day, paid: { $money: [1250, "GBP"] } },
  });

/** Sends a form as a browser does: with everything that the server rendered into it. */
function submit(inputs: Record<string, string | File>, headers: Record<string, string> = {}) {
  const body = new FormData();
  const rendered = { "pakshi.website": "", "pakshi.opened": String(Date.now() - 60_000) };
  for (const [name, value] of Object.entries({ ...rendered, ...inputs })) body.append(name, value);
  return onSite("/pakshi/forms/enquiries", {
    method: "POST",
    body,
    redirect: "manual",
    headers: {
      Origin: "https://site.example",
      Referer: "https://site.example/contact?from=home",
      "CF-Connecting-IP": "203.0.113.7",
      ...headers,
    },
  });
}

it("refuses an old answer when staff reuse a question ID for a different question", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const collection = "enquiries";
  const save = (label: string, revision: string | null) =>
    olga.call("records.save_questions", {
      collection,
      questions: [{ id: "name", field: { kind: "text", label } }],
      revision,
    });
  const child = await save("Child name", null);
  const opened = await askAsSite("forms.questions", { forms: [collection] }, null);
  expect(await opened.json()).toMatchObject({
    ok: { enquiries: [{ revision: child.revision, field: { label: "Child name" } }] },
  });

  const parent = await save("Parent name", child.revision);
  const contact = { name: "Asha", email: "asha@example.com" };
  const old = { ...contact, "answers.name": "Rowan" };
  const json = { Accept: "application/json" };
  const stale = await submit({ ...old, "pakshi.question-revision": child.revision }, json);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ message: expect.stringMatching(/reload/iu), errors: {} });

  const unversioned = await submit(old);
  expect(unversioned.status).toBe(409);
  const page = await unversioned.text();
  expect(page).toContain('href="/contact?from=home#form-enquiries"');
  expect(page).not.toContain("Rowan");
  const list = () => olga.call("records.list", { collection, show: "all", ...listing });
  expect((await list()).items).toEqual([]);
  await settle();
  expect(await readEmails()).toEqual([]);

  const refreshed = await (await onSite("/pakshi/forms/enquiries")).json();
  expect(refreshed).toMatchObject({
    questions: [{ revision: parent.revision, field: { label: "Parent name" } }],
  });
  const sent = await submit(
    { ...contact, "pakshi.question-revision": parent.revision, "answers.name": "Blair" },
    json,
  );
  expect(await sent.json()).toMatchObject({ sent: true });
  expect((await list()).items).toMatchObject([
    { values: { answers: [{ question: "Parent name", answer: "Blair" }] } },
  ]);
});

it("stops asking staff questions when the site turns them off", async () => {
  const site = (staffQuestions: boolean) =>
    siteOf({
      collections: {
        enquiries: { made: "form", fields: { email: { kind: "text" } }, staffQuestions },
      },
    });
  await openSite(site(true));
  const olga = await openAsOwner();
  const { revision } = await olga.call("records.save_questions", {
    collection: "enquiries",
    questions: [{ id: "name", field: { kind: "text", label: "Child name" } }],
    revision: null,
  });
  await openSite(site(false));
  const form = await onSite("/pakshi/forms/enquiries");
  expect(await form.json()).toMatchObject({ questions: [] });
  const contact = { email: "family@example.org" };
  const old = await submit({
    ...contact,
    "pakshi.question-revision": revision,
    "answers.name": "Rowan",
  });
  expect(old.status).toBe(409);
  expect((await submit(contact)).status).toBe(303);
  const { items } = await olga.call("records.list", {
    collection: "enquiries",
    show: "all",
    ...listing,
  });
  expect(items).toMatchObject([{ values: contact }]);
  expect(JSON.stringify(items)).not.toContain("Rowan");
});

it("keeps the original question on a no-script submission and retries only the missed notification", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const id = crypto.randomUUID();
  const { revision } = await olga.call("records.save_questions", {
    collection: "enquiries",
    questions: [
      { id, field: { kind: "select", label: "Which room?", options: ["Attic", "Hall"] } },
    ],
    revision: null,
  });
  const asked = await (await onSite("/pakshi/forms/enquiries")).json();
  expect(asked).toMatchObject({ questions: [{ id, field: { label: "Which room?" } }] });

  const missing = await submit({
    "pakshi.question-revision": revision,
    name: "",
    email: "asha",
    photo: new File(["not a photo"], "me.jpg", { type: "image/jpeg" }),
    [`answers.${id}`]: "Cellar",
  });
  expect(missing.status).toBe(422);
  const page = await missing.text();
  for (const label of ["Your name", "Email", "Which room?", "Photo"]) expect(page).toContain(label);
  expect(page).toContain('href="/contact?from=home#form-enquiries"');
  expect(
    (await olga.call("records.list", { ...listing, collection: "enquiries", show: "all" })).items,
  ).toEqual([]);
  await settle();
  expect(await readEmails()).toEqual([]);

  const sent = await submit({
    "pakshi.question-revision": revision,
    name: "Asha <b>Rao</b>",
    email: "asha@example.com",
    people: "4",
    // In summer, London is an hour ahead.
    arrives: "2027-07-01T18:00",
    photo: new File([], ""),
    [`answers.${id}`]: "Attic",
  });
  expect([sent.status, sent.headers.get("Location")]).toEqual([
    303,
    "https://site.example/contact?from=home&sent=enquiries#form-enquiries",
  ]);
  // The question goes, and the answer stays with the words of the question.
  await olga.call("records.save_questions", { collection: "enquiries", questions: [], revision });
  const { items } = await olga.call("records.list", {
    collection: "enquiries",
    show: "all",
    ...listing,
  });
  expect(items).toMatchObject([
    {
      title: "Asha <b>Rao</b>",
      values: {
        people: 4,
        arrives: { $date: "2027-07-01T17:00:00.000Z" },
        photo: null,
        answers: [{ question: "Which room?", answer: "Attic" }],
      },
    },
  ]);

  await settle();
  const emails = await readEmails();
  expect(emails).toMatchObject([
    { to: "desk@site.example", subject: "Enquiries: Asha <b>Rao</b>", replyTo: "asha@example.com" },
  ]);
  expect(emails[0]?.text).toContain("Which room?\nAttic");
  const problems = async () =>
    (await olga.call("attention.list", {})).filter(({ section }) => section === "problem");
  const failed = await problems();
  expect(failed).toMatchObject([{ count: 1, failedJobs: { canRunAgain: true } }]);
  const job = failed[0]?.failedJobs;
  assert.isDefined(job);

  await olga.call("forms.save_settings", {
    collection: "enquiries",
    revision: null,
    notify: ["desk@site.example", "backup@site.example"],
    thanks: {},
    reply: {},
  });
  await olga.call("jobs.run_again", { ids: job.ids });
  await settle();
  expect((await readEmails()).map(({ to }) => to).sort()).toEqual([
    "backup@site.example",
    "desk@site.example",
  ]);
  expect(await problems()).toEqual([]);
});

it("tells staff how many records wait for them, until their state changes", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const add = (family: string) =>
    olga.call("records.create", {
      collection: "referrals",
      id: crypto.randomUUID(),
      values: { family },
    });
  const [okafor, patel] = [await add("Okafor"), await add("Patel")];
  await olga.call("records.create", {
    collection: "referrals",
    id: crypto.randomUUID(),
    values: { family: "Moreau", status: "New" },
  });
  const waiting = async () =>
    (await olga.call("attention.list", {})).filter(({ section }) => section === "waiting");
  expect(await waiting()).toMatchObject([
    {
      title: "Families",
      detail: "Needs a yes",
      count: 2,
      opens: { collection: "referrals", isWaiting: true },
    },
  ]);

  const { id, version } = okafor;
  const values = { status: "Yes" };
  await olga.call("records.change", { collection: "referrals", id, version, values });
  // The number in the menu is only for whoever can do something about it.
  expect(await olga.call("attention.waiting", {})).toMatchObject([
    { count: 1, opens: { place: "collection", collection: "referrals", isWaiting: true } },
  ]);
  const wren = await openAsColleague(olga, "Wren", "writer");
  expect(await wren.call("attention.waiting", {})).toEqual([]);
  await olga.call("records.delete", {
    collection: "referrals",
    id: patel.id,
    forever: false,
  });
  expect(await waiting()).toEqual([]);
});

it("shows the newest messages of a form among what happened lately", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  await submit({ name: "Asha", email: "asha@example.com" });
  await submit({ name: "Nobody", email: "nobody@example.com" });
  const messages = (await olga.call("attention.list", {})).filter(
    ({ opens }) => opens?.place === "entry" && opens.collection === "enquiries",
  );
  expect(messages).toMatchObject([
    { section: "lately", title: "Nobody", detail: "Enquiries" },
    { section: "lately", title: "Asha", detail: "Enquiries" },
  ]);
});

it("explains rejected submissions without recording or emailing the answers", async () => {
  await openSite(desk);
  const owner = await openAsOwner();
  const person = { name: "Asha", email: "asha@example.com" };
  const json = { Accept: "application/json" };
  const refused = async (inputs: Record<string, string>, headers: Record<string, string> = {}) => {
    const answer = await submit({ ...person, ...inputs }, { ...json, ...headers });
    expect(answer.status).toBe(422);
    return (await answer.json<{ message: string }>()).message;
  };
  expect(await refused({ "pakshi.website": "https://spam.example" })).toMatch(/hidden box/u);
  expect(await refused({ "pakshi.waited": "0" })).toMatch(/quick/u);
  expect(await refused({}, { Origin: "https://elsewhere.example" })).toMatch(/another website/u);
  await settle();
  expect(await readEmails()).toEqual([]);
  const list = () =>
    owner.call("records.list", { collection: "enquiries", show: "all", ...listing });
  expect((await list()).items).toEqual([]);
  const corrected = await submit(person, { ...json, "Accept-Language": "fr" });
  expect(await corrected.json()).toMatchObject({ sent: true });
  expect((await list()).items).toMatchObject([{ values: person }]);
});

it("caps one network at 20 enquiries without blocking another network", async () => {
  await openSite(desk);
  const owner = await openAsOwner();
  const person = { name: "Asha", email: "asha@example.com" };
  const json = { Accept: "application/json" };
  for (let sent = 0; sent < 20; sent += 1) expect((await submit(person, json)).status).toBe(200);
  expect((await submit({ ...person, name: "Blocked" }, json)).status).toBe(429);
  const elsewhere = await submit(
    { ...person, name: "Ravi" },
    { ...json, "CF-Connecting-IP": "203.0.113.8" },
  );
  expect(await elsewhere.json()).toEqual({ sent: true, thanks: null });
  const { items } = await owner.call("records.list", {
    ...listing,
    collection: "enquiries",
    show: "all",
  });
  expect(items).toHaveLength(21);
  expect(items.map(({ title }) => title)).toContain("Ravi");
  expect(items.map(({ title }) => title)).not.toContain("Blocked");
});

async function recordVisit() {
  const id = crypto.randomUUID();
  const values = { family: "Okafor", concern: "Asked us not to phone." };
  const written = { change: "create", collection: "visits", id, values };
  const result = await askAsSite("data.write", { changes: [written] }, null);
  expect(await result.json()).toMatchObject({ ok: [values] });
  return id;
}

it("keeps hidden visit notes out of staff reads, searches, exports and edits", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const id = await recordVisit();
  const visits = { collection: "visits", show: "all" } as const;
  const all = { ...visits, ...listing };
  const { record } = await olga.call("records.open", { collection: "visits", id });
  const { items } = await olga.call("records.list", all);
  expect(items).toMatchObject([{ id, values: { family: "Okafor" } }]);
  expect((await olga.call("records.list", { ...all, search: "phone" })).items).toEqual([]);
  const { csv } = await olga.call("records.export", {
    ...visits,
    search: null,
    where: {},
    orderBy: [],
  });
  expect(csv).toContain("Okafor");
  for (const result of [await olga.call("studio.open", {}), items, record, csv])
    expect(JSON.stringify(result)).not.toMatch(/concern|not to phone/iu);

  const change = { collection: "visits", id, version: record.version };
  for (const field of ["nothing", "concern"])
    await expect(
      olga.call("records.change", { ...change, values: { [field]: "x" } }),
    ).rejects.toMatchObject({ code: "invalid", problems: [{ field }] });
  const edited = await olga.call("records.change", { ...change, values: { family: "Okafor-Lee" } });
  expect(edited.values).toEqual({ family: "Okafor-Lee" });

  const saved = await askAsSite(
    "data.get",
    {
      collection: "visits",
      language: null,
      include: [],
      withPrivate: false,
      by: { id },
    },
    null,
  );
  expect(await saved.json()).toMatchObject({
    ok: { family: "Okafor-Lee", concern: "Asked us not to phone." },
  });
});

it("lets the site's tell action read and disclose a hidden visit note", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const id = await recordVisit();
  const { record } = await olga.call("records.open", { collection: "visits", id });
  expect(record.actions).toEqual(["tell"]);
  expect(
    await olga.call("records.run_action", {
      collection: "visits",
      id,
      action: "tell",
      language: "en",
      input: {},
    }),
  ).toEqual({ message: "Told the desk: Asked us not to phone." });
});

it("omits the visitor's hidden reason from the desk notification", async () => {
  await openSite(desk);
  await submit({ name: "Ravi", email: "ravi@example.com", reason: "Lost my job in March" });
  await settle();
  const mail = await readEmails();
  expect(mail).toMatchObject([{ to: "desk@site.example", text: expect.stringContaining("Ravi") }]);
  expect(JSON.stringify(mail)).not.toContain("Lost my job");
});

it("exports what visitors wrote without letting Excel run it", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  await submit({ name: '=HYPERLINK("https://evil.example";"Click")', email: "a@example.com" });
  await submit({ name: "Ravi, and\nfriends", email: "b@example.com", people: "2" });
  const { name, csv } = await olga.call("records.export", {
    collection: "enquiries",
    show: "all",
    search: null,
    where: {},
    orderBy: [["name", "asc"]],
  });
  expect(name).toMatch(/^Enquiries \d{4}-\d{2}-\d{2}\.csv$/u);
  const [heading, formula, ...rest] = csv.split("\r\n");
  expect(heading).toBe("\uFEFFSent,Your name,Email,People,Arrives,Photo");
  expect(formula).toMatch(
    /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}|T\d{2}:\d{2}:\d{2}\.\d{3}Z),"'=HYPERLINK\(""https:\/\/evil\.example"";""Click""\)",a@example\.com,,,$/u,
  );
  expect(rest.join("\r\n")).toMatch(/,"Ravi, and\nfriends",b@example\.com,2,,\r\n$/u);
});

it("advertises and enforces the site's collection permissions for staff", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const { collections } = await olga.call("studio.open", {});
  const permissions = Object.fromEntries(
    collections.map(({ name, can }) => [name, { create: can.create, change: can.change }]),
  );
  const editable = { create: true, change: true };
  const readOnly = { create: false, change: false };
  expect(permissions).toEqual({
    hours: editable,
    classes: editable,
    bookings: editable,
    referrals: editable,
    votes: readOnly,
    visits: editable,
    enquiries: readOnly,
  });
  await expect(
    olga.call("records.create", { collection: "votes", id: "1", values: { vote: "yes" } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    olga.call("records.list", { collection: "secrets", show: "all", ...listing }),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("preserves the latest booking after a stale edit or a change to a read-only field", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const asha = await book(olga, "Asha");
  const record = { collection: "bookings", id: asha.id };
  const changed = await olga.call("records.change", {
    ...record,
    version: asha.version,
    values: { name: "A." },
  });
  await expect(
    olga.call("records.change", { ...record, version: asha.version, values: { name: "B." } }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    olga.call("records.change", { ...record, version: changed.version, values: { source: "me" } }),
  ).rejects.toMatchObject({ code: "invalid", problems: [{ field: "source" }] });
  expect(await olga.call("records.open", record)).toMatchObject({
    record: { version: changed.version, values: { name: "A.", source: "Studio" } },
  });
});

it("restores a deleted booking only when a place is available again", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  await book(olga, "Asha");
  const ravi = await book(olga, "Ravi");
  await expect(book(olga, "Mira")).rejects.toMatchObject({ code: "full" });
  await olga.call("records.delete", { collection: "bookings", id: ravi.id, forever: false });
  const mira = await book(olga, "Mira");
  const back = () => olga.call("records.bring_back", { collection: "bookings", id: ravi.id });
  await expect(back()).rejects.toMatchObject({ code: "full" });
  const active = await olga.call("records.list", {
    collection: "bookings",
    show: "all",
    ...listing,
  });
  expect(active.items.map(({ title }) => title).sort()).toEqual(["Asha", "Mira"]);
  await olga.call("records.delete", { collection: "bookings", id: mira.id, forever: false });
  expect(await back()).toMatchObject({ title: "Ravi", deletedAt: null });
  const deleted = await olga.call("records.list", {
    collection: "bookings",
    show: "deleted",
    ...listing,
  });
  expect(deleted.items.map(({ title }) => title)).toEqual(["Mira"]);
  await olga.call("records.delete", { collection: "bookings", id: mira.id, forever: true });
  await expect(
    olga.call("records.open", { collection: "bookings", id: mira.id }),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("runs an eligible booking action and translates the site’s refusal", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const confirm = (id: string, input: Record<string, string>, staff: Pick<Studio, "call"> = olga) =>
    staff.call("records.run_action", {
      collection: "bookings",
      id,
      action: "confirm",
      language: "en",
      input,
    });
  const asha = await book(olga, "Asha");
  expect(asha.actions).toEqual(["confirm"]);
  expect(await confirm(asha.id, { day: "2027-03-02" })).toEqual({
    message: "Asha comes on 2027-03-02, says Olga.",
  });
  await expect(confirm(asha.id, {})).rejects.toMatchObject({
    code: "invalid",
    problems: [{ field: "day" }],
  });
  const nobody = await book(olga, "Nobody");
  await expect(confirm(nobody.id, { day: "2027-03-02" })).rejects.toMatchObject({
    code: "condition",
    collection: "bookings",
    message: expect.stringContaining("enough room"),
  });
  const french = createStaffClient({ send: olga.send, language: () => "fr" });
  await expect(confirm(nobody.id, { day: "2027-03-02" }, french)).rejects.toMatchObject({
    code: "condition",
    collection: "bookings",
    message: expect.stringContaining("assez de place"),
  });
  const old = await book(olga, "Old", "2026-01-01");
  expect(old.actions).toEqual([]);
  await expect(confirm(old.id, { day: "2027-03-02" })).rejects.toMatchObject({
    code: "condition",
  });
});

it("exports the full report when the Studio preview stops at 1,000 rows", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const { rows, isCut } = await olga.call("reports.run", { name: "busy" });
  expect([rows.length, isCut, rows[1]]).toEqual([1000, true, { day: "2027-03-01", people: 1 }]);
  const withPhone = await withApp(olga);
  const { name, csv } = await withPhone.call("reports.export", { name: "busy" });
  expect(name).toMatch(/^Busy days \d{4}-\d{2}-\d{2}\.csv$/u);
  const lines = csv.split("\r\n");
  expect(lines).toHaveLength(1003);
  expect(lines[0]).toBe("\uFEFFDay,People");
  // The screen stops at a thousand, and the file has the last one too.
  expect(lines.at(-2)).toBe("2027-03-01,1000");
});

it("lets a Studio page read an authorized report but never run a record action", async () => {
  await openSite({
    ...desk,
    roles: { helper: { label: "Helper", can: ["visits.read"] } },
    handlers: {
      ...desk.handlers,
      pages: [{ name: "desk", label: "Desk", needs: "any staff" }],
    },
  });
  const owner = await openAsOwner();
  const helper = await openAsColleague(owner, "Hal", "helper");
  const { id } = await book(owner, "Asha");
  await expect(owner.pageQuery("desk", "reports.run", { name: "busy" })).resolves.toMatchObject({
    rows: expect.arrayContaining([{ day: "2027-03-01", people: 1 }]),
    isCut: true,
  });
  await expect(helper.pageQuery("desk", "reports.run", { name: "busy" })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    owner.pageQuery("desk", "records.run_action", {
      collection: "bookings",
      id,
      action: "confirm",
      language: "en",
      input: { day: "2027-03-02" },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});

it("shows a button and a report only to staff who may use them", async () => {
  const { handlers } = desk;
  const giveBack = { collection: "bookings", name: "give-back", label: "Give it back", input: {} };
  await openSite({
    ...desk,
    payments: { currencies: { GBP: "stripe" } },
    roles: { helper: { label: "Helper", can: ["bookings.edit"] } },
    handlers: {
      ...handlers,
      actions: [...handlers.actions, { ...giveBack, needs: "payments.refund" }],
      reports: [
        ...handlers.reports,
        { name: "sums", label: "Sums", needs: "payments.read", columns: {} },
      ],
    },
  });
  const olga = await openAsOwner();
  const hal = await openAsColleague(olga, "Hal", "helper");
  const mara = await openAsColleague(olga, "Mara", "manager");
  const { id } = await book(olga, "Asha");
  const seenBy = async (studio: Studio) => {
    const { collections, reports } = await studio.call("studio.open", {});
    const actions = collections.find(({ name }) => name === "bookings")?.actions ?? [];
    return [
      actions.flatMap(({ name, needsCode }) => (name === "give-back" ? [{ needsCode }] : [])),
      reports.map(({ name }) => name),
    ];
  };
  const press = (studio: Studio) =>
    studio.call("records.run_action", {
      collection: "bookings",
      id,
      action: "give-back",
      language: "en",
      input: {},
    });

  expect(await seenBy(hal)).toEqual([[], ["busy"]]);
  await expect(press(hal)).rejects.toMatchObject({ code: "not_allowed" });
  for (const call of ["reports.run", "reports.export"] as const)
    await expect(hal.call(call, { name: "sums" })).rejects.toMatchObject({ code: "not_allowed" });

  // A manager may give money back, once they have connected an authenticator app.
  expect(await seenBy(mara)).toEqual([[{ needsCode: true }], ["busy", "sums"]]);
  await expect(press(mara)).rejects.toMatchObject({ code: "second_step" });
  expect(await handlersSeen()).not.toContain("action:bookings.give-back");
});

it("names a record without a text by its date, as its reader writes it", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const hour = { collection: "hours", id: "first" };
  const starts = { $date: "2025-07-01T16:00:00.000Z" };
  await olga.call("records.create", { ...hour, values: { starts, room: 2 } });
  const titleFor = async (language: "en" | "fr") => {
    const studio = createStaffClient({ send: olga.send, language: () => language });
    return (await studio.call("records.open", hour)).record.title;
  };
  expect(await titleFor("en")).toMatch(/^Tue, Jul 1, 2025, 5:00\sPM$/u);
  expect(await titleFor("fr")).toBe("mar. 1 juil. 2025, 17:00");
});

it("asks for a code before many people leave Studio in a file, and not for a few", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const visits = {
    collection: "visits",
    show: "all",
    search: null,
    where: {},
    orderBy: [],
  } as const;
  const add = async (from: number, to: number) => {
    for (let number = from; number < to; number += 1)
      await olga.call("records.create", {
        collection: "visits",
        id: `v${number}`,
        values: { family: "Okafor" },
      });
  };
  await add(0, 20);
  expect((await olga.call("records.export", visits)).csv.split("\n").length).toBeGreaterThan(20);
  await add(20, 21);
  await expect(olga.call("records.export", visits)).rejects.toMatchObject({ code: "second_step" });
  const withPhone = await withApp(olga);
  expect((await withPhone.call("records.export", visits)).csv).toContain("Okafor");
  expect(withPhone.asked).toHaveLength(1);
});
