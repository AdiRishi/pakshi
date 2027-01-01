import { getRequestHeader } from "@tanstack/react-start/server";
import { defineSite, content, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: {
      voice: field.text(),
      letters: field.boolean(),
      familyId: field.reference({ to: "families", visitor: "read", optional: true }),
      teamIds: field.reference({
        to: "teams",
        many: true,
        visitor: "read",
        optional: true,
        whenDeleted: "clear",
      }),
    },
  },
  data: {
    families: records({ fields: { name: field.text() } }),
    teams: records({ fields: { name: field.text() } }),
    songs: content({ fields: { title: field.text() } }),
    absences: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { evening: field.date() },
    }),
    scores: records({
      label: "Borrowed scores",
      owned: true,
      whenAccountDeleted: "refuse",
      fields: { title: field.text() },
    }),
    rooms: records({
      label: "Rooms",
      owned: true,
      whenAccountDeleted: "refuseIfUsed",
      fields: { name: field.text() },
    }),
    rehearsals: records({ fields: { roomId: field.reference({ to: "rooms" }) } }),
    fees: records({
      label: "Fees",
      owned: true,
      whenAccountDeleted: "keep",
      fields: { term: field.text() },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

const deleteAccount = (visitor: Awaited<ReturnType<typeof local.visitor>>) =>
  visitor.fetch("/pakshi/account/delete", {
    method: "POST",
    headers: { Origin: "https://site.test" },
    body: new URLSearchParams(),
  });

it("keeps what belongs to a member apart, until they delete their account", async () => {
  const asha = await local.visitor({ email: "asha@choir.example", voice: "alto" });
  const ravi = await local.visitor({ email: "ravi@choir.example", voice: "bass" });
  const accountId = asha.accountId ?? "";

  await asha.run(async () => {
    expect(await site.accounts.current()).toMatchObject({ id: accountId, voice: "alto" });
    await site.data.absences.create({ evening: "2027-03-01" });
    await site.system.access.give({ accountId, opens: { songs: "all" } });
    expect(await site.access.has("songs", "all")).toBe(true);
  });
  await ravi.run(async () => {
    expect((await site.data.absences.list({ limit: 10 })).items).toEqual([]);
    expect(await site.access.has("songs", "all")).toBe(false);
    const { items } = await site.system.data.absences.list({
      include: { account: true },
      limit: 10,
    });
    expect(items).toMatchObject([{ accountId, account: { email: "asha@choir.example" } }]);
  });

  const other = await ravi.run(() => site.data.absences.create({ evening: "2027-03-08" }));
  expect((await deleteAccount(asha)).status).toBe(303);
  expect(await asha.run(() => site.accounts.current())).toBeNull();
  await ravi.run(async () => {
    expect((await site.system.data.absences.list({ limit: 10 })).items).toMatchObject([
      { id: other.id, accountId: ravi.accountId },
    ]);
    expect(await site.system.accounts.get({ id: accountId })).toBeNull();
    expect(await Array.fromAsync(site.system.access.holders("songs"))).toEqual([]);
  });
});

it("keeps an account while it has something that must be settled first", async () => {
  const lena = await local.visitor({ email: "lena@choir.example", voice: "alto" });
  const { id } = await lena.run(async () => {
    await site.data.absences.create({ evening: "2027-04-01" });
    return site.data.scores.create({ title: "Requiem" });
  });

  const refused = await deleteAccount(lena);
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain("Borrowed scores");
  await lena.run(async () => {
    expect((await site.data.absences.list({ limit: 10 })).items).toHaveLength(1);
    await site.data.scores.delete(id);
  });
  expect((await deleteAccount(lena)).status).toBe(303);
});

it("keeps an account only while others need what it has", async () => {
  const host = await local.visitor({ email: "host@choir.example", voice: "bass" });
  const rehearsal = await host.run(async () => {
    const { id: roomId } = await site.data.rooms.create({ name: "The barn" });
    return site.system.data.rehearsals.create({ roomId });
  });
  const refused = await deleteAccount(host);
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain("Rehearsals");
  expect(await host.run(() => site.data.rooms.all())).toMatchObject([
    { id: rehearsal.roomId, name: "The barn" },
  ]);
  await host.run(() => site.system.data.rehearsals.delete(rehearsal.id));
  expect((await deleteAccount(host)).status).toBe(303);
});

it("keeps what the business must keep when an account goes, without its owner", async () => {
  const mira = await local.visitor({ email: "mira@choir.example", voice: "soprano" });
  const other = await local.visitor({ email: "omar@choir.example", voice: "tenor" });
  const { id } = await mira.run(() => site.data.fees.create({ term: "Spring 2027" }));

  expect((await deleteAccount(mira)).status).toBe(303);
  await other.run(async () => {
    expect(await site.system.data.fees.get({ id })).toMatchObject({
      term: "Spring 2027",
      accountId: null,
    });
    expect((await site.data.fees.list({ limit: 10 })).items).toEqual([]);
    expect(
      (await site.system.data.fees.list({ where: { accountId: null }, limit: 10 })).items,
    ).toHaveLength(1);
  });
});

it("keeps the visitor country header within the current request", async () => {
  const india = { headers: { "cf-ipcountry": "IN" } };
  const mira = await local.visitor(undefined, india);
  const guest = await local.visitor();
  const countryOf = (visitor: typeof mira) =>
    visitor.run(async () => getRequestHeader("cf-ipcountry") ?? null);
  expect(await countryOf(mira)).toBe("IN");
  expect(await countryOf(guest)).toBeNull();
});

it("finds only the people who opted into letters", async () => {
  const mira = await local.visitor({ email: "reader@choir.example", voice: "alto" });
  await local.visitor({ email: "silent@choir.example", voice: "bass", letters: false });
  await mira.run(async () => {
    await site.system.accounts.update(mira.accountId ?? "", { letters: true });
    const found = await Array.fromAsync(site.system.accounts.all({ where: { letters: true } }));
    expect(found).toMatchObject([{ email: "reader@choir.example", voice: "alto" }]);
    const { items } = await site.system.accounts.list({
      where: { voice: { in: ["tenor"] }, letters: true },
      limit: 10,
    });
    expect(items).toEqual([]);
  });
});

it("signs visitors in after the clock has moved past the end of a session", async () => {
  await local.advance("95 days");
  const jon = await local.visitor({ email: "jon@choir.example", voice: "bass" });
  await jon.run(async () => {
    expect(await site.accounts.current()).toMatchObject({ id: jon.accountId });
  });
});

it("keeps a family while somebody belongs to it, and lets people leave a team that is gone", async () => {
  const visitor = await local.visitor();
  const { families, teams } = site.system.data;
  const make = () =>
    Promise.all([
      families.create({ name: "Okafor" }),
      teams.create({ name: "Tea" }),
      teams.create({ name: "Chairs" }),
    ]);
  const [family, tea, chairs] = await visitor.run(make);
  const { accountId } = await local.visitor({
    email: "ada@choir.example",
    voice: "alto",
    familyId: family.id,
    teamIds: [tea.id, chairs.id],
  });
  const id = accountId ?? "";

  await expect(visitor.run(() => families.delete(family.id))).rejects.toMatchObject({
    code: "in_use",
  });
  await visitor.run(() => teams.delete(tea.id));
  expect(await visitor.run(() => site.system.accounts.get({ id }))).toMatchObject({
    familyId: family.id,
    teamIds: [chairs.id],
  });
  await visitor.run(() => site.system.accounts.update(id, { familyId: null }));
  await visitor.run(() => families.delete(family.id));
});

it("opens to everybody of a family what the family was given, for as long as they belong to it", async () => {
  const visitor = await local.visitor();
  const { access, accounts, data } = site.system;
  const { id } = await visitor.run(() => data.families.create({ name: "Rao" }));
  const to = { families: id };
  const join = (email: string, familyId: string | null) =>
    local.visitor({ email, voice: "alto", familyId });
  const [meera, tom] = [
    await join("meera@choir.example", id),
    await join("tom@choir.example", null),
  ];
  const maySing = (who: typeof meera) => who.run(() => site.access.has("songs", "all"));

  await visitor.run(() => access.give({ to, opens: { songs: "all" } }));
  expect(await visitor.run(() => access.has("songs", "all", { to }))).toBe(true);
  expect([await maySing(meera), await maySing(tom)]).toEqual([true, false]);

  await visitor.run(() => accounts.update(tom.accountId ?? "", { familyId: id }));
  await visitor.run(() => accounts.update(meera.accountId ?? "", { familyId: null }));
  expect([await maySing(meera), await maySing(tom)]).toEqual([false, true]);
  const holders = await visitor.run(() => Array.fromAsync(access.holders("songs")));
  expect(holders.map(({ account }) => account.email)).toContain("tom@choir.example");
  expect(holders.map(({ account }) => account.email)).not.toContain("meera@choir.example");

  await visitor.run(() => access.end({ to, opens: { songs: "all" } }));
  expect(await maySing(tom)).toBe(false);
  await visitor.run(() => access.give({ to, opens: { songs: "all" } }));
  expect(await maySing(tom)).toBe(true);
  await visitor.run(() => accounts.update(tom.accountId ?? "", { familyId: null }));
  expect(await maySing(tom)).toBe(false);
});

it("ends a member's access when the family gift expires", async () => {
  const visitor = await local.visitor();
  const { id } = await visitor.run(() => site.system.data.families.create({ name: "Shah" }));
  const member = await local.visitor({ email: "raj@choir.example", voice: "alto", familyId: id });
  const until = site.at(site.today({ days: 40 }), "12:00");
  await visitor.run(() =>
    site.system.access.give({ to: { families: id }, opens: { songs: "all" }, until }),
  );
  const maySing = () => member.run(() => site.access.has("songs", "all"));
  await local.advance("39 days");
  expect(await maySing()).toBe(true);
  await local.advance(until);
  expect(await maySing()).toBe(false);
});

it("removes a permanent gift when the family is deleted for good", async () => {
  const visitor = await local.visitor();
  const { access, data } = site.system;
  const { id } = await visitor.run(() => data.families.create({ name: "Lee" }));
  const to = { families: id };
  await visitor.run(() => access.give({ to, opens: { songs: "all" } }));
  expect(await visitor.run(() => access.has("songs", "all", { to }))).toBe(true);
  await visitor.run(() => data.families.delete(id));
  await local.advance("32 days");
  expect(await visitor.run(() => access.has("songs", "all", { to }))).toBe(false);
});
