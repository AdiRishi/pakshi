import type { SiteDefinition } from "@repo/definition";
import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import {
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
        source: { kind: "text", readOnly: true, default: "Studio" },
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
      waiting: { status: "Needs a yes" },
    },
    votes: { made: "records", fields: { vote: { kind: "text" } }, staff: "read" },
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
      // D1 joins at most five SELECTs, and nothing says how many buttons a site can have.
      ...["one", "two", "three", "four", "five"].map((name) => ({
        collection: "bookings",
        name,
        label: name,
        when: { name: "Many" },
        input: {},
      })),
      {
        collection: "bookings",
        name: "confirm",
        label: "Confirm",
        when: { day: { gte: "2027-01-01" } },
        input: { day: { kind: "date" } },
      },
      {
        collection: "enquiries",
        name: "invite",
        label: "Invite them",
        dealsWithIt: true,
        input: {},
      },
    ],
    reports: [
      {
        name: "busy",
        label: "Busy days",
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

it("takes a form from a browser without JavaScript, and tells the desk once", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const id = crypto.randomUUID();
  await olga.call("records.save_questions", {
    form: "enquiries",
    questions: [
      { id, field: { kind: "select", label: "Which room?", options: ["Attic", "Hall"] } },
    ],
    revision: null,
  });
  const asked = await (await onSite("/pakshi/forms/enquiries")).json();
  expect(asked).toMatchObject({ questions: [{ id, field: { label: "Which room?" } }] });

  const missing = await submit({
    name: "",
    email: "asha",
    photo: new File(["not a photo"], "me.jpg", { type: "image/jpeg" }),
    [`answers.${id}`]: "Cellar",
  });
  expect(missing.status).toBe(422);
  const page = await missing.text();
  expect(page).toContain("<strong>Your name</strong><br />Please fill this in.");
  expect(page).toContain("<strong>Email</strong><br />Write an email address");
  expect(page).toContain("<strong>Which room?</strong><br />Choose one of the options.");
  expect(page).toContain("<strong>Photo</strong><br />This isn&#39;t an image, or it is damaged.");
  expect(page).toContain('href="/contact?from=home#form-enquiries"');

  const sent = await submit({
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
  expect(await olga.call("records.count_waiting", {})).toMatchObject([
    { collection: "enquiries", count: 1 },
  ]);

  // The question goes, and the answer stays with the words of the question.
  const { revision } = await olga.call("records.questions", { form: "enquiries" });
  await olga.call("records.save_questions", { form: "enquiries", questions: [], revision });
  const { items } = await olga.call("records.list", {
    collection: "enquiries",
    show: "new",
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
  const emails = (await readEmails()).filter(({ to }) => to === "desk@site.example");
  expect(emails).toMatchObject([
    { subject: "Enquiries: Asha <b>Rao</b>", replyTo: "asha@example.com" },
  ]);
  expect(emails[0]?.text).toContain("Which room?\nAttic");
  // One of the two addresses is wrong, and somebody has to hear about that.
  const problems = (await olga.call("attention.list", {})).filter(
    ({ section }) => section === "problem",
  );
  expect(problems).toMatchObject([
    { title: "Nobody got an email about something that a visitor sent" },
  ]);

  const handled = await olga.call("records.mark_handled", {
    collection: "enquiries",
    id: items[0]?.id ?? "",
    handled: true,
  });
  expect(handled.handled).toMatchObject({ by: "Olga" });
  expect(await olga.call("records.count_waiting", {})).toEqual([]);
});

it("tells staff how many records wait for them, until somebody has dealt with them", async () => {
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
      opens: { collection: "referrals", where: { status: "Needs a yes" } },
    },
  ]);

  const { id, version } = okafor;
  const values = { status: "Yes" };
  await olga.call("records.change", { collection: "referrals", id, version, values });
  expect(await olga.call("records.count_waiting", {})).toEqual([
    { collection: "referrals", count: 1 },
  ]);
  await olga.call("records.delete", {
    collection: "referrals",
    id: patel.id,
    forever: false,
  });
  expect(await waiting()).toEqual([]);
});

it("takes a message off the list once a button has dealt with it", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  await submit({ name: "Nobody", email: "nobody@example.com" });
  await submit({ name: "Asha", email: "asha@example.com" });
  const waiting = async () => {
    const list = { ...listing, collection: "enquiries", show: "new" } as const;
    return (await olga.call("records.list", list)).items;
  };
  const press = (id: string) =>
    olga.call("records.run_action", {
      collection: "enquiries",
      id,
      action: "invite",
      language: "en",
      input: {},
    });
  const [asha, nobody] = (await waiting()).map(({ id }) => id);
  await press(asha ?? "");
  await expect(press(nobody ?? "")).rejects.toMatchObject({ code: "condition" });
  // The site refused one of the two, so somebody still has to look at it.
  expect((await waiting()).map(({ title }) => title)).toEqual(["Nobody"]);
  const handled = { ...listing, collection: "enquiries", show: "handled" } as const;
  expect((await olga.call("records.list", handled)).items).toMatchObject([
    { title: "Asha", handled: { by: "Olga" } },
  ]);
});

it("stops programs, and says so to a person that it takes for one", async () => {
  await openSite(desk);
  const person = { name: "Asha", email: "asha@example.com" };
  const json = { Accept: "application/json" };
  const refused = async (inputs: Record<string, string>, headers: Record<string, string> = {}) => {
    const answer = await submit({ ...person, ...inputs }, { ...json, ...headers });
    return (await answer.json<{ message?: string }>()).message;
  };
  expect(await refused({ "pakshi.website": "https://spam.example" })).toMatch(/hidden box/u);
  expect(await refused({ "pakshi.opened": String(Date.now()) })).toBe(
    "That was very quick. Please send it again.",
  );
  expect(await refused({}, { Origin: "https://elsewhere.example" })).toMatch(/another website/u);
  expect(await refused({}, { "Accept-Language": "fr" })).toBeUndefined();

  // From here on, the same network sends more than any group of people would.
  const codes = [];
  for (let sent = 0; sent < 20; sent += 1) codes.push((await submit(person, json)).status);
  expect(codes.filter((code) => code === 200)).toHaveLength(16);
  expect(codes.at(-1)).toBe(429);
  const elsewhere = await submit(person, { ...json, "CF-Connecting-IP": "203.0.113.8" });
  expect(await elsewhere.json()).toEqual({ sent: true });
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
  expect(heading).toBe("\uFEFFSent,Your name,Email,People,Arrives,Photo,Handled,Handled by");
  expect(formula).toMatch(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2},"'=HYPERLINK\(""https:\/\/evil\.example"";""Click""\)",a@example\.com,,,,,$/u,
  );
  expect(rest.join("\r\n")).toMatch(/,"Ravi, and\nfriends",b@example\.com,2,,,,\r\n$/u);
});

it("lets staff change what the site allows, and nothing that changed under their hands", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const { collections } = await olga.call("studio.open", {});
  expect(collections.map(({ name, can }) => [name, can.create, can.change])).toEqual([
    ["hours", true, true],
    ["classes", true, true],
    ["bookings", true, true],
    ["referrals", true, true],
    ["votes", false, false],
    ["enquiries", false, false],
  ]);
  await expect(
    olga.call("records.create", { collection: "votes", id: "1", values: { vote: "yes" } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    olga.call("records.list", { collection: "secrets", show: "all", ...listing }),
  ).rejects.toMatchObject({ code: "not_found" });

  const asha = await book(olga, "Asha");
  const ravi = await book(olga, "Ravi");
  await expect(book(olga, "Mira")).rejects.toMatchObject({ code: "full" });
  const record = { collection: "bookings", id: asha.id };
  await olga.call("records.change", { ...record, version: asha.version, values: { name: "A." } });
  await expect(
    olga.call("records.change", { ...record, version: asha.version, values: { name: "B." } }),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    olga.call("records.change", { ...record, version: asha.version, values: { source: "me" } }),
  ).rejects.toMatchObject({ problems: [{ field: "source" }] });

  // Somebody else takes the place of the deleted one, and then there is no way back.
  await olga.call("records.delete", { collection: "bookings", id: ravi.id, forever: false });
  const mira = await book(olga, "Mira");
  const back = () => olga.call("records.bring_back", { collection: "bookings", id: ravi.id });
  await expect(back()).rejects.toMatchObject({ code: "full" });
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

it("runs the site's own buttons and reports", async () => {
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
    problems: [{ field: "day", message: "Please fill this in." }],
  });
  const nobody = await book(olga, "Nobody");
  await expect(confirm(nobody.id, { day: "2027-03-02" })).rejects.toMatchObject({
    code: "condition",
    message: "There's no place left in Bookings.",
  });
  const french = createStaffClient({ send: olga.send, language: () => "fr" });
  await expect(confirm(nobody.id, { day: "2027-03-02" }, french)).rejects.toMatchObject({
    message: "Il n'y a plus de place dans Réservations.",
  });
  const old = await book(olga, "Old", "2026-01-01");
  expect(old.actions).toEqual([]);
  await expect(confirm(old.id, { day: "2027-03-02" })).rejects.toMatchObject({
    code: "condition",
  });

  const { rows, isCut } = await olga.call("reports.run", { name: "busy" });
  expect([rows.length, isCut, rows[1]]).toEqual([1000, true, { day: "2027-03-01", people: 1 }]);
  const { name, csv } = await olga.call("reports.export", { name: "busy" });
  expect(name).toMatch(/^Busy days \d{4}-\d{2}-\d{2}\.csv$/u);
  const lines = csv.split("\r\n");
  expect(lines[0]).toBe("\uFEFFDay,People");
  // The screen stops at a thousand, and the file has the last one too.
  expect(lines.at(-2)).toBe("2027-03-01,1000");
});

it("shows a button and a report only to staff who may use them", async () => {
  const { handlers } = desk;
  const giveBack = { collection: "bookings", name: "give-back", label: "Give it back", input: {} };
  await openSite({
    ...desk,
    handlers: {
      ...handlers,
      actions: [...handlers.actions, { ...giveBack, needs: "refunds" }],
      reports: [...handlers.reports, { name: "sums", label: "Sums", needs: "money", columns: {} }],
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

  // A manager may give money back, once they have signed in with a code.
  expect(await seenBy(mara)).toEqual([[{ needsCode: true }], ["busy", "sums"]]);
  await expect(press(mara)).rejects.toMatchObject({ code: "second_step" });
  expect(await handlersSeen()).not.toContain("action:bookings.give-back");
});

it("names a record without a text by its date, as its reader writes it", async () => {
  await openSite(desk);
  const olga = await openAsOwner();
  const hour = { collection: "hours", id: "first" };
  const starts = { $date: "2031-07-01T16:00:00.000Z" };
  await olga.call("records.create", { ...hour, values: { starts, room: 2 } });
  const titleFor = async (language: "en" | "fr") => {
    const studio = createStaffClient({ send: olga.send, language: () => language });
    return (await studio.call("records.open", hour)).record.title;
  };
  expect(await titleFor("en")).toMatch(/^Tue, Jul 1, 2031, 5:00\sPM$/u);
  expect(await titleFor("fr")).toBe("mar. 1 juil. 2031, 17:00");
});
