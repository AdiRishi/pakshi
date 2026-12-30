import type { Json, PrivateLink } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  handlersSeen,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
  withApp,
} from "../support/studio.ts";
import { openVisitor } from "../support/visitor.ts";

const text = { kind: "text" } as const;
const studio = siteOf({
  roles: {
    helper: { label: "Helper", can: ["people.edit"] },
    teacher: { label: "Teacher", can: ["lessons.edit"] },
    clerk: { label: "Clerk", can: ["people.edit", "fees.read"] },
    planner: { label: "Planner", can: ["people.read", "visits.edit"] },
  },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: {
      level: { kind: "number", private: true, optional: true },
      role: {
        kind: "select",
        options: ["Member", "Leader"],
        default: "Member",
        changeNeeds: "staff.edit",
      },
      owes: { kind: "money", currency: "GBP", optional: true, visitor: "read" },
    },
  },
  collections: {
    courses: { made: "content", fields: { title: { kind: "text" } } },
    lessons: { made: "records", owned: true, fields: { topic: { kind: "text" } } },
    // As in the guide for letters: the site needs it, and Studio shows it to nobody.
    letters: {
      made: "records",
      owned: true,
      staff: "hidden",
      fields: { topic: text, stop: { kind: "privateLink", path: "/letters/$token" } },
    },
    fees: { made: "records", owned: true, fields: { due: { kind: "money", currency: "GBP" } } },
    visits: {
      made: "records",
      readers: ["nurseId"],
      fields: {
        topic: text,
        nurseId: { kind: "account", optional: true },
        inside: { ...text, optional: true, private: true, staff: "hidden" },
      },
    },
  },
});

/** The site's own code makes an account, as an import would. */
async function addPerson(person: { email: string; [field: string]: Json }) {
  const answer = await askAsSite("accounts.add", { person, invite: null }, null);
  return (await answer.json<{ ok: { id: string } }>()).ok.id;
}

async function openFrontDesk() {
  await openSite({
    ...studio,
    roles: { desk: { label: "Front desk", can: ["people.read", "courses.read", "lessons.edit"] } },
  });
  const olga = await openAsOwner("Olga");
  const hana = await openAsColleague(olga, "Hana", "desk");
  const accountId = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  const ravi = await addPerson({ email: "ravi@home.example", name: "Ravi", level: 1 });
  return { olga, hana, accountId, ravi };
}

it("lets the front desk read people and their course access but not grant it", async () => {
  const { olga, hana, accountId } = await openFrontDesk();
  const emil = await openAsColleague(olga, "Emil", "editor");
  const found = await hana.call("accounts.list", { search: "rao home", cursor: null });
  expect(found.items).toMatchObject([{ id: accountId, name: "Asha Rao" }]);
  expect(await hana.call("accounts.open", { id: accountId })).toMatchObject({
    email: "asha@home.example",
    values: { level: 3 },
  });
  await expect(emil.call("accounts.list", { search: null, cursor: null })).rejects.toMatchObject({
    code: "not_allowed",
  });

  const course = { collection: "courses", id: "yoga" };
  const { revision } = await olga.call("content.save_draft", {
    ...course,
    language: "en",
    values: { title: "Yoga" },
    seo: null,
    revision: null,
  });
  await olga.call("content.publish", { ...course, languages: ["en"], revision });
  const gift = { accountId, opens: { courses: "yoga" } };
  await expect(hana.call("access.give", { ...gift, until: null })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await olga.call("entries.find", { collection: "courses", search: "yo" })).toEqual([
    { id: "yoga", title: "Yoga" },
  ]);
  expect(await hana.call("access.list", { accountId })).toEqual([]);
  await olga.call("access.give", { ...gift, until: null });
  expect(await hana.call("access.list", { accountId })).toMatchObject([
    { collection: "courses", opens: "yoga", because: "gift", until: null },
  ]);
  await olga.call("access.end", gift);
  expect(await hana.call("access.list", { accountId })).toEqual([]);
});

it("lets the owner delete a student and their lesson but refuses the front desk", async () => {
  const { olga, hana, accountId, ravi } = await openFrontDesk();
  const lesson = { collection: "lessons", id: "first" };
  await hana.call("records.create", { ...lesson, values: { topic: "Breathing", accountId } });
  await expect(hana.call("accounts.delete", { id: accountId })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect((await hana.call("records.open", lesson)).record.account).toMatchObject({ id: accountId });

  await olga.call("accounts.delete", { id: accountId });
  await expect(hana.call("records.open", lesson)).rejects.toMatchObject({ code: "not_found" });
  expect((await hana.call("accounts.list", { search: null, cursor: null })).items).toMatchObject([
    { id: ravi },
  ]);
});

it("keeps a record and access for somebody who called and has no account", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const phone = "+23051234567";
  const { id: accountId } = await olga.call("accounts.create", {
    person: { phone },
    invite: false,
  });
  await olga.call("records.create", {
    collection: "lessons",
    id: "first",
    values: { topic: "Breathing", accountId },
  });
  const { record } = await olga.call("records.open", { collection: "lessons", id: "first" });
  expect(record.account).toEqual({ id: accountId, name: null, email: null, phone });
  await olga.call("access.give", { accountId, opens: { courses: "all" }, until: null });
  expect(await olga.call("access.list", { accountId })).toMatchObject([{ opens: "all" }]);

  const log = { search: null, limit: 10, cursor: null };
  expect((await olga.call("activity.list", log)).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: "accounts.create",
        thing: expect.objectContaining({ id: accountId, name: phone }),
      }),
    ]),
  );
});

it("lets only staff who see all of a record choose who reads it on the site", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const ed = await openAsColleague(olga, "Ed", "planner");
  const nurseId = await addPerson({ email: "ed@home.example", name: "Ed", level: 1 });
  const visit = { collection: "visits", id: "first" };
  await ed.call("records.create", { ...visit, values: { topic: "Knee" } });
  const change = async (staff: typeof ed, values: Record<string, Json>) => {
    const { record } = await staff.call("records.open", visit);
    return staff.call("records.change", { ...visit, version: record.version, values });
  };

  // The site shows a reader what Studio hides from him, and he could choose himself.
  await expect(change(ed, { nurseId })).rejects.toMatchObject({
    code: "not_allowed",
    fields: ["nurseId"],
  });
  const { collections } = await ed.call("studio.open", {});
  expect(collections.find(({ name }) => name === "visits")?.fields["nurseId"]).toMatchObject({
    staff: "read",
  });
  await change(olga, { nurseId });
  await change(ed, { topic: "Hip", nurseId });
});

it("lets nobody set the address of a person who has more than their own role shows", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hal = await openAsColleague(olga, "Hal", "helper");
  const setAddress = async (staff: typeof olga, id: string, email: string) => {
    const { version } = await staff.call("accounts.open", { id });
    return staff.call("accounts.change", { id, version, values: { email } });
  };
  const patient = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  const caller = { person: { phone: "+230 5123 4567" }, invite: false };
  const { id: callerId } = await olga.call("accounts.create", caller);
  const { id: strangerId } = await olga.call("accounts.create", caller);
  for (const accountId of [patient, callerId])
    await olga.call("records.create", {
      collection: "lessons",
      id: `of-${accountId}`,
      values: { topic: "A private diagnosis", accountId },
    });

  const refused = { code: "not_allowed", message: expect.stringContaining("Lessons") };
  await expect(setAddress(hal, patient, "hal@evil.example")).rejects.toMatchObject(refused);
  await expect(setAddress(hal, callerId, "hal@evil.example")).rejects.toMatchObject(refused);
  await setAddress(olga, callerId, "ines@home.example");
  await expect(hal.call("accounts.invite", { id: callerId })).rejects.toMatchObject(refused);
  // Nothing is theirs, so there is nothing to see.
  expect(await setAddress(hal, strangerId, "tom@home.example")).toMatchObject({
    email: "tom@home.example",
  });
  // Clea reads the fees without their amounts, and the site shows those to the owner.
  const clea = await openAsColleague(olga, "Clea", "clerk");
  await olga.call("records.create", {
    collection: "fees",
    id: "march",
    values: { due: { $money: [2500, "GBP"] }, accountId: strangerId },
  });
  const fee = { collection: "fees", id: "march" };
  // From the bin, somebody can bring it back.
  for (const forever of [false, true]) {
    await expect(setAddress(clea, strangerId, "clea@evil.example")).rejects.toMatchObject({
      code: "not_allowed",
      message: expect.stringContaining("Fees"),
    });
    await olga.call("records.delete", { ...fee, forever });
  }
  // The same for an amount in the account itself.
  const setOwes = async (owes: Json) => {
    const { version } = await olga.call("accounts.open", { id: strangerId });
    await olga.call("accounts.change", { id: strangerId, version, values: { owes } });
  };
  await setOwes({ $money: [123_400, "GBP"] });
  await expect(setAddress(clea, strangerId, "clea@evil.example")).rejects.toMatchObject({
    code: "not_allowed",
    message: expect.stringContaining("Owes"),
  });
  await setOwes(null);
  await olga.call("access.give", {
    accountId: strangerId,
    opens: { courses: "all" },
    until: null,
  });
  await expect(setAddress(hal, strangerId, "hal@evil.example")).rejects.toMatchObject({
    code: "not_allowed",
    message: expect.stringContaining("Courses"),
  });
});

it("lets an owner set the address of somebody who has what Studio shows to nobody", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hal = await openAsColleague(olga, "Hal", "helper");
  const accountId = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  const letter = { change: "create", collection: "letters", id: "a" };
  const written = await askAsSite(
    "data.write",
    { changes: [{ ...letter, values: { topic: "Spring", accountId } }] },
    null,
  );
  expect(await written.json()).toMatchObject({ ok: [{ topic: "Spring" }] });
  await olga.call("access.give", { accountId, opens: { courses: "all" }, until: null });
  const setAddress = async (staff: typeof olga, email: string) => {
    const { version } = await staff.call("accounts.open", { id: accountId });
    return staff.call("accounts.change", { id: accountId, version, values: { email } });
  };
  const { courses: _, ...collections } = studio.collections;
  for (const site of [studio, { ...studio, collections }]) {
    await openSite(site);
    await expect(setAddress(hal, "hal@evil.example")).rejects.toMatchObject({
      code: "not_allowed",
    });
    const email = `asha.${Object.keys(site.collections).length}@home.example`;
    expect(await setAddress(olga, email)).toMatchObject({ email });
  }
});

it("lets staff give access only to what they see themselves", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hal = await openAsColleague(olga, "Hal", "helper");
  const accountId = await addPerson({ email: "hal@home.example", name: "Hal", level: 1 });
  const gift = { accountId, opens: { courses: "all" }, until: null };
  await expect(hal.call("access.give", gift)).rejects.toMatchObject({
    code: "not_allowed",
    message: expect.stringContaining("Courses"),
  });
  await olga.call("access.give", gift);
  expect(await olga.call("access.list", { accountId })).toMatchObject([{ opens: "all" }]);
});

it("shows teachers the student name on a lesson but hides their email and phone", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const tim = await openAsColleague(olga, "Tim", "teacher");
  const contact = { email: "asha@home.example", phone: "+23051234567" };
  const accountId = await addPerson({ ...contact, name: "Asha Rao", level: 3 });
  const lesson = { collection: "lessons", id: "first" };
  await olga.call("records.create", { ...lesson, values: { topic: "Breathing", accountId } });
  expect((await olga.call("records.open", lesson)).record.account).toMatchObject(contact);
  const { record } = await tim.call("records.open", lesson);
  expect(record.account).toEqual({ id: accountId, name: "Asha Rao", email: null, phone: null });
});

it("lets only the staff that a field names change it, also through a button of the site", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hana = await openAsColleague(olga, "Hana", "helper");
  const id = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  const change = async (staff: typeof olga, values: Record<string, Json>) => {
    const { version } = await staff.call("accounts.open", { id });
    return staff.call("accounts.change", { id, version, values });
  };

  const refused = { code: "not_allowed", message: expect.stringContaining('"Role"') };
  await expect(change(hana, { role: "Leader" })).rejects.toMatchObject(refused);
  const person = { email: "hana@home.example", role: "Leader" };
  await expect(hana.call("accounts.create", { person, invite: false })).rejects.toMatchObject(
    refused,
  );
  const helper = {
    permissions: ["people.edit"],
    hasAuthenticator: false,
    passedSecondStep: false,
    id: "hal",
    name: "Hal",
    press: "1",
    button: "Make them a teacher",
  } as const;
  const answer = await askAsSite("accounts.update", { id, changes: { role: "Leader" } }, helper);
  expect(await answer.json()).toMatchObject({ refused });

  // What stays as it is holds nobody up.
  expect(await change(hana, { level: 4, role: "Member" })).toMatchObject({ values: { level: 4 } });
  expect(await change(olga, { role: "Leader" })).toMatchObject({ values: { role: "Leader" } });
  expect(await change(hana, { level: 5 })).toMatchObject({ values: { role: "Leader" } });
});

it("requires staff verification to replace a lost email address and revokes the old private link", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const before = "asha@home.example";
  const id = await addPerson({ email: before, name: "Asha Rao", level: 3 });
  const visitor = openVisitor();
  await visitor.visit("/sign-in/code", await visitor.requestCode(before));
  const session = visitor.session();
  assert.isDefined(session);
  const letter = { change: "create", collection: "letters", id: "a" };
  const values = { topic: "Spring", accountId: id };
  await askAsSite("data.write", { changes: [{ ...letter, values }] }, null);

  const read = { collection: "letters", language: null, include: [], withPrivate: true };
  const linkFor = async (who: string | null) => {
    const answer = await askAsSite("data.get", { ...read, by: { id: letter.id } }, null, who);
    const { ok } = await answer.json<{ ok: { stop: { $link: PrivateLink } } }>();
    return ok.stop.$link.token;
  };
  const readLink = async (stop: string) =>
    (
      await askAsSite("data.get", { ...read, by: { key: { stop } } }, null, { guest: "reader" })
    ).json();
  const link = await linkFor(session);
  const spring = { ok: { id: letter.id, topic: "Spring" } };
  expect(await readLink(link)).toMatchObject(spring);

  const { version } = await olga.call("accounts.open", { id });
  const change = { id, version, email: "Asha@Work.example" };
  await expect(olga.call("accounts.change_address", change)).rejects.toMatchObject({
    code: "second_step",
  });
  // Hal's role doesn't show the letters that this account opens.
  const hal = await withApp(await openAsColleague(olga, "Hal", "helper"));
  await expect(hal.call("accounts.change_address", change)).rejects.toMatchObject({
    code: "not_allowed",
  });

  const withPhone = await withApp(olga);
  const sent = (await readEmails()).length;
  expect(await withPhone.call("accounts.change_address", change)).toMatchObject({
    email: "asha@work.example",
    hasSignedIn: true,
  });
  expect(await readLink(link)).toEqual({ ok: null });
  const replacement = await linkFor(null);
  expect(await readLink(replacement)).toMatchObject(spring);

  // Before Asha has used it, a second change takes a code too.
  const opened = await olga.call("accounts.open", { id });
  const next = { email: "hal@home.example" };
  await expect(
    olga.call("accounts.change", { id, version: opened.version, values: next }),
  ).rejects.toMatchObject({ code: "invalid" });
  await settle();
  const notices = (await readEmails()).slice(sent);
  expect(notices.map(({ to }) => to)).toEqual(
    expect.arrayContaining([before, "asha@work.example"]),
  );
  const log = async () =>
    (await olga.call("activity.list", { search: null, limit: 10, cursor: null })).items;
  expect(await log()).toContainEqual(
    expect.objectContaining({
      operation: "accounts.change_address",
      by: expect.objectContaining({ name: "Olga" }),
      changes: [expect.objectContaining({ before, after: "asha@work.example" })],
    }),
  );
  await olga.call("accounts.delete", { id });
  const entry = (await log()).find(({ operation }) => operation === "accounts.change_address");
  expect(entry?.says).toContain(id);
  expect(JSON.stringify(entry)).not.toContain(before);
});

it("keeps one record of group creation after a retry and deletion of the first member", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const id = await addPerson({ email: "ines@home.example", name: "Ines" });
  const change = { id, join: [], leave: [], create: { once: crypto.randomUUID(), name: "Choir" } };
  await olga.call("groups.change", change);
  await olga.call("groups.change", change);
  await olga.call("accounts.delete", { id });

  const { items } = await olga.call("activity.list", { search: "Choir", cursor: null });
  expect(items).toMatchObject([{ by: { name: "Olga" }, thing: { kind: "group", name: "Choir" } }]);
});

it("gives access to everybody in the list at once", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const add = async (name: string) =>
    (await olga.call("accounts.create", { person: { name }, invite: false })).id;
  const ids = [await add("Asha"), await add("Bela")];
  const { seen } = await olga.call("accounts.list", { search: null, cursor: null, total: true });
  const chosen = { list: { search: null }, total: 2, seen: seen ?? "", except: [] };
  const gift = { opens: { courses: "all" }, until: null };
  expect(
    await olga.callMany("access.give", gift, chosen, { id: crypto.randomUUID() }),
  ).toMatchObject({ done: 2, refused: [] });
  const grants = ids.map((accountId) => olga.call("access.list", { accountId }));
  expect(await Promise.all(grants)).toMatchObject([[{ because: "gift" }], [{ because: "gift" }]]);
});

it("deletes nobody whom a colleague has changed since somebody chose them", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const add = async (name: string) =>
    (await olga.call("accounts.create", { person: { name, level: 1 }, invite: false })).id;
  const ids = [];
  for (let number = 10; number < 40; number += 1) ids.push(await add(`Pupil ${number}`));
  const orderBy = [["name", "asc"]] as const;
  const list = { search: null, where: { level: 1 }, orderBy };
  const { total, seen } = await olga.call("accounts.list", { ...list, cursor: null, total: true });
  const everybody = { list, total: total ?? 0, seen: seen ?? "", except: [] };
  const change = async (id: string) => {
    const { version } = await olga.call("accounts.open", { id });
    await olga.call("accounts.change", { id, version, values: { name: "Stays with us" } });
  };

  // It stops after the first few. A colleague changes one of the others, and it goes on.
  const id = crypto.randomUUID();
  const stopping = new AbortController();
  const stopped = olga.callMany("accounts.delete", {}, everybody, {
    id,
    signal: stopping.signal,
    onProgress: (done) => {
      if (done > 0) stopping.abort();
    },
  });
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  const changed = ids.at(-1) ?? "";
  await change(changed);
  expect(await olga.goOnWithMany("accounts.delete", { id })).toMatchObject({
    done: 29,
    refused: [{ id: changed, name: "Stays with us" }],
  });
  await olga.call("accounts.open", { id: changed });

  // The page of a person asks for the same.
  const { version } = await olga.call("accounts.open", { id: changed });
  await olga.call("accounts.change", { id: changed, version, values: { level: 2 } });
  await expect(olga.call("accounts.delete", { id: changed, version })).rejects.toMatchObject({
    code: "condition",
  });
});

it("ends only the piano gift and leaves access to all courses intact", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const add = async (name: string) =>
    (await olga.call("accounts.create", { person: { name }, invite: false })).id;
  const [all, one, none] = [await add("All"), await add("One"), await add("None")];
  const give = (accountId: string, courses: string) =>
    olga.call("access.give", { accountId, opens: { courses }, until: null });
  await give(all, "all");
  await give(one, "piano");
  const ended = await olga.callMany(
    "access.end",
    { opens: { courses: "piano" } },
    { list: { search: null }, ids: [all, one, none] },
    { id: crypto.randomUUID() },
  );
  expect(ended).toMatchObject({
    done: 1,
    refused: [{ id: all }, { id: none }],
  });
  expect(ended.refused[0]?.message).not.toBe(ended.refused[1]?.message);
  const grants = (accountId: string) => olga.call("access.list", { accountId });
  expect(await grants(all)).toMatchObject([
    { collection: "courses", opens: "all", because: "gift" },
  ]);
  expect(await grants(one)).toEqual([]);
  expect(await grants(none)).toEqual([]);
});

it("narrows and sorts the list of people, and invites those whom it finds", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const add = async (person: { [field: string]: Json }) =>
    (await olga.call("accounts.create", { person, invite: false })).id;
  const zoe = await add({ name: "zoe", phone: "+44 20 7946 0958", role: "Leader" });
  const asha = await add({ email: "asha@home.example", name: "Asha", role: "Leader" });
  const elodie = await add({ name: "Élodie", role: "Leader" });
  const bela = await add({ email: "bela@home.example", role: "Leader" });
  await add({ email: "carl@home.example", name: "Carl" });
  const idsOf = async (asked: Partial<Parameters<typeof olga.call<"accounts.list">>[1]>) =>
    (await olga.call("accounts.list", { search: null, cursor: null, ...asked })).items.map(
      ({ id }) => id,
    );
  expect(await idsOf({ where: { hasAccount: false }, orderBy: [["name", "asc"]] })).toEqual([
    elodie,
    zoe,
  ]);
  expect(await idsOf({ search: "élo" })).toEqual([elodie]);
  const leaders = { search: null, where: { role: "Leader" }, orderBy: [["name", "asc"]] } as const;
  const { items, total, seen } = await olga.call("accounts.list", {
    ...leaders,
    cursor: null,
    total: true,
  });
  expect(items.map(({ id }) => id)).toEqual([asha, bela, elodie, zoe]);
  assert.isNotNull(total);
  assert.isNotNull(seen);
  expect((await idsOf({ orderBy: [["name", "desc"]] }))[0]).toBe(zoe);
  await expect(idsOf({ orderBy: [["phone", "asc"]] })).rejects.toMatchObject({ code: "invalid" });

  const chosen = { list: leaders, total, seen, except: [elodie] };
  const invited = await olga.callMany("accounts.invite", {}, chosen, { id: crypto.randomUUID() });
  expect(invited).toMatchObject({ done: 2, refused: [{ id: zoe, name: "zoe" }] });
  await advanceTo(Date.now() + 60_000);
  const invitedTo = (await readEmails()).map(({ to }) => to);
  expect(invitedTo.filter((to) => to.endsWith("@home.example")).toSorted()).toEqual([
    "asha@home.example",
    "bela@home.example",
  ]);
});

it("keeps no address of a person that the site used as the name of something done once", async () => {
  await openSite({ ...studio, events: { "visit.asked": { fields: { day: { kind: "date" } } } } });
  const olga = await openAsOwner("Olga");
  const address = "asha@home.example";
  const id = await addPerson({ email: address, name: "Asha", level: 1 });
  const once = `${address} 2027-03-04`;
  const event = { event: "visit.asked", values: { day: "2027-03-04" }, once };
  const letter = {
    subject: "Your visit",
    parts: [{ text: "Hello" }],
    replyTo: null,
    unsubscribe: null,
  };
  for (const [call, input] of [
    ["events.emit", event],
    ["data.write", { changes: [], events: [{ ...event, once: `${once} again` }] }],
    ["email.send", { ...letter, to: address, once, secret: false }],
  ] as const)
    expect(await (await askAsSite(call, input, null)).json()).toHaveProperty("ok");
  await settle();

  await olga.call("accounts.delete", { id });
  await advanceTo(Date.now() + 40 * 24 * 3_600_000);
  // What a real site would have sent is only kept where nothing is sent.
  const tables = await rows(`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name <> 'email_simulated' AND name NOT GLOB '_cf_*'`);
  const found = [];
  for (const { name } of tables)
    if (JSON.stringify(await rows(`SELECT * FROM "${name}"`)).includes(address)) found.push(name);
  expect(found).toEqual([]);
});

it("lets staff put somebody into a family only if they see all that the family may open", async () => {
  await openSite(
    siteOf({
      roles: { helper: { label: "Helper", can: ["people.edit"] } },
      accounts: {
        join: "invited",
        signInWith: ["email"],
        fields: {
          familyId: { kind: "reference", to: "families", visitor: "read", optional: true },
        },
      },
      collections: {
        families: { made: "records", fields: { name: text } },
        plans: { made: "records", label: "Care plans", fields: { topic: text } },
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  const hal = await openAsColleague(olga, "Hal", "helper");
  for (const id of ["rao", "okafor"])
    await olga.call("records.create", { collection: "families", id, values: { name: id } });
  const plans = { collection: "families", opens: { plans: "all" }, until: null };
  await askAsSite("access.share", { ...plans, id: "rao" }, null);
  const unknown = await askAsSite("access.share", { ...plans, id: "roa" }, null);
  expect(await unknown.json()).toMatchObject({ refused: { code: "not_found" } });

  const add = (staff: typeof hal, familyId: string, email: string) =>
    staff.call("accounts.create", { person: { email, familyId }, invite: false });
  const refused = { code: "not_allowed", message: expect.stringContaining("Care plans") };
  await expect(add(hal, "rao", "hal@evil.example")).rejects.toMatchObject(refused);
  const { id, version } = await add(hal, "okafor", "ada@home.example");
  await expect(
    hal.call("accounts.change", { id, version, values: { familyId: "rao" } }),
  ).rejects.toMatchObject(refused);
  await olga.call("accounts.change", { id, version, values: { familyId: "rao" } });
  expect(await olga.call("access.list", { accountId: id })).toMatchObject([
    { collection: "plans", because: "gift", through: { collection: "families", id: "rao" } },
  ]);
  // With the address, he could sign in as her.
  const { version: next } = await hal.call("accounts.open", { id });
  await expect(
    hal.call("accounts.change", { id, version: next, values: { email: "hal@evil.example" } }),
  ).rejects.toMatchObject(refused);
});

it("ends access when a deletion clears family membership and keeps the gift on restore", async () => {
  await openSite(
    siteOf({
      accounts: {
        join: "anyone",
        signInWith: ["email"],
        fields: {
          familyId: {
            kind: "reference",
            to: "families",
            visitor: "read",
            optional: true,
            whenDeleted: "clear",
          },
        },
      },
      collections: {
        families: { made: "records", fields: { name: text } },
        courses: { made: "records", fields: { name: text } },
      },
      handlers: {
        events: ["access.started", "access.ended"].map((event) => ({ event, name: "Roster" })),
        jobs: [],
        actions: [],
        reports: [],
        workflows: [],
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  const family = { collection: "families", id: "rao" };
  await olga.call("records.create", { ...family, values: { name: "Rao" } });
  const person = { email: "asha@home.example", familyId: family.id };
  const { id } = await olga.call("accounts.create", { person, invite: false });
  await askAsSite("access.share", { ...family, opens: { courses: "all" }, until: null }, null);
  const roster = async () => {
    await settle();
    return (await handlersSeen()).filter((name) => name.endsWith(":Roster"));
  };
  const started = "event:access.started:Roster";
  const ended = "event:access.ended:Roster";
  expect(await roster()).toEqual([started]);

  await olga.call("records.delete", { ...family, forever: false });
  expect(await olga.call("access.list", { accountId: id })).toEqual([]);
  expect(await roster()).toEqual([started, ended]);

  await olga.call("records.bring_back", family);
  const { version } = await olga.call("accounts.open", { id });
  await olga.call("accounts.change", { id, version, values: { familyId: family.id } });
  expect(await roster()).toEqual([started, ended, started]);
});

it("finds a student with no selection after staff delete their last club", async () => {
  await openSite(
    siteOf({
      collections: { clubs: { made: "records", fields: { name: text } } },
      accounts: {
        join: "anyone",
        signInWith: ["email"],
        fields: {
          clubIds: {
            kind: "reference",
            to: "clubs",
            visitor: "read",
            optional: true,
            many: true,
            whenDeleted: "clear",
          },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  for (const id of ["choir", "chess"])
    await olga.call("records.create", { collection: "clubs", id, values: { name: id } });
  const asha = await addPerson({ email: "asha@home.example", clubIds: ["choir", "chess"] });
  const ravi = await addPerson({ email: "ravi@home.example", clubIds: [] });
  const find = async (clubIds: Json) => {
    const input = { where: { clubIds }, limit: 10, cursor: null };
    return (await askAsSite("accounts.page", input, null)).json();
  };

  await olga.call("records.delete", { collection: "clubs", id: "choir", forever: false });
  expect(await find({ has: "chess" })).toMatchObject({
    ok: { items: [{ id: asha, clubIds: ["chess"] }] },
  });

  await olga.call("records.delete", { collection: "clubs", id: "chess", forever: false });
  expect(await olga.call("accounts.open", { id: asha })).toMatchObject({
    values: { clubIds: null },
  });
  expect(await find(null)).toMatchObject({ ok: { items: [{ id: asha, clubIds: null }] } });
  expect(await find({ not: null })).toMatchObject({ ok: { items: [{ id: ravi, clubIds: [] }] } });
});
