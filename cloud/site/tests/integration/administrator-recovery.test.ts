import { isNotFound } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { addMember, chooseAdministrator, openOne, openPeople } from "../../src/pages/people";
import { openStudioSetup } from "../../src/pages/site";
import { openSites } from "../../src/pages/sites";
import { begin } from "../../src/people/beginning";
import { site } from "../../src/site";
import { cloud, invite, local, named, openInstallation, signInCode } from "../cloud";

const { visitor: ada, remove, findRemoved } = await openInstallation();
const { secrets } = site;
afterEach(async () => {
  Object.assign(site, { secrets });
  const { people } = await ada.run(() => openPeople());
  for (const { id, email, isAdministrator } of people)
    if (isAdministrator && email !== named)
      await ada.run(() => chooseAdministrator({ id, isOne: false }));
});

function recover(email: string) {
  const id = crypto.randomUUID();
  Object.assign(site, { secrets: { ...cloud.secrets, ADMINISTRATOR: `${email}\n${id}` } });
  return id;
}

it("notifies only the other administrators when an active administrator recovers access", async () => {
  const owner = await invite("tori");
  const email = "bo@pakshi-installation.example";
  const bo = await local.visitor({ email });
  const id = bo.accountId;
  expect.assert(id);
  expect(await ada.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({ ok: true });
  const organization = owner.organizationId;
  expect(
    await owner.visitor.run(() => addMember({ organization, email, role: "owner" })),
  ).toMatchObject({ ok: true });

  const before = (await local.emails()).length;
  const secret = recover(email);
  await Promise.all([ada.run(() => openDoor()), bo.run(begin)]);
  await local.advance("1 minute");
  const messages = (await local.emails()).slice(before);
  expect(messages.map(({ to }) => to).toSorted()).toEqual([named, email]);
  expect(messages.find(({ to }) => to === email)?.text).toContain("As an administrator");
  const notice = messages.find(({ to }) => to === named);
  expect.assert(notice);
  expect(notice.text).toContain(email);
  expect(notice.text).toMatch(/\d{1,2} \w+ \d{4}, \d{2}:\d{2} UTC/u);
  expect(notice.text).toContain("https://site.test/people");
  expect(notice.text).toContain("People");
  expect(JSON.stringify(messages)).not.toContain(secret);
  expect(notice.text).not.toContain("/sign-in");
  expect(await bo.run(() => openSites())).toMatchObject({
    invitations: [{ organizationId: organization, role: "owner" }],
  });
  await expect(bo.run(() => openStudioSetup({ name: owner.params.project }))).rejects.toSatisfy(
    isNotFound,
  );
});

it("retries a failed welcome without undoing a demotion and honors a fresh recovery", async () => {
  const email = "sam@pakshi-installation.example";
  const sam = await local.visitor({ email });
  const id = sam.accountId;
  expect.assert(id);
  const before = (await local.emails()).length;
  const recipients = async () =>
    (await local.emails())
      .slice(before)
      .map(({ to }) => to)
      .toSorted();
  const person = () => ada.run(() => openOne({ id }));
  recover(email);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to === email) throw new Error("Mail queue unavailable");
      return send(message);
    });
    await Promise.all([ada.run(() => openDoor()), sam.run(begin)]);
    expect(await person()).toMatchObject({ isAdministrator: true, organizations: [] });
    expect(await recipients()).toEqual([named]);
    expect(await ada.run(() => chooseAdministrator({ id, isOne: false }))).toMatchObject({
      ok: true,
    });
  }
  await local.advance("2 minutes");
  expect(await recipients()).toEqual([named, email]);
  expect(await person()).toMatchObject({ isAdministrator: false });

  recover(email);
  await ada.run(() => openDoor());
  await local.advance("1 minute");
  expect(await person()).toMatchObject({ isAdministrator: true, organizations: [] });
  expect(await recipients()).toEqual([named, named, email, email]);
});

it("resumes an interrupted readmission without repeating the appointment", async () => {
  const email = "ren@pakshi-installation.example";
  const ren = await local.visitor({ email });
  const id = ren.accountId;
  expect.assert(id);
  await remove(id);
  expect(await findRemoved(email)).toMatchObject({ open: null });
  const before = (await local.emails()).length;
  recover(email);
  {
    using unblock = vi.spyOn(site.system.accounts, "unblock");
    unblock.mockRejectedValueOnce(new Error("Unblock interrupted"));
    await expect(ada.run(begin)).rejects.toThrow("Unblock interrupted");
  }
  await local.advance("2 minutes");
  expect(await findRemoved(email)).toBeUndefined();
  expect(await ada.run(() => openOne({ id }))).toMatchObject({
    isAdministrator: true,
    organizations: [],
  });
  expect(
    (await local.emails())
      .slice(before)
      .map(({ to }) => to)
      .toSorted(),
  ).toEqual([named, email]);
  expect(await signInCode(await local.visitor(), email)).toBeDefined();
});

it("keeps the original recipients across a lost queue reply and a second recovery", async () => {
  const peer = "kim@pakshi-installation.example";
  const kim = await local.visitor({ email: peer });
  const id = kim.accountId;
  expect.assert(id);
  expect(await ada.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({ ok: true });
  const first = "lee@example.com";
  const next = "ray@example.com";
  const before = (await local.emails()).length;
  recover(first);
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to === peer) throw new Error("Queue unavailable");
      await send(message);
      if (message.to === named) throw new Error("Queue reply lost");
    });
    await ada.run(() => openDoor());
    expect(await ada.run(() => chooseAdministrator({ id, isOne: false }))).toMatchObject({
      ok: true,
    });
  }
  recover(next);
  await ada.run(() => openDoor());
  await local.advance("2 minutes");
  const messages = (await local.emails()).slice(before);
  expect(messages.map(({ to }) => to).toSorted()).toEqual([named, named, peer, first, first, next]);
  const delayed = messages.find(({ to }) => to === peer);
  expect(delayed?.text).toContain(first);
  expect(delayed?.text).not.toContain(named);
  expect(delayed?.text).not.toContain(next);
});

it("keeps the returning account open when a slower readmission finishes last", async () => {
  const email = "mai@pakshi-installation.example";
  const mai = await local.visitor({ email });
  const id = mai.accountId;
  expect.assert(id);
  await remove(id);
  recover(email);
  const block = site.system.accounts.block.bind(site.system.accounts);
  using slow = vi.spyOn(site.system.accounts, "block");
  slow.mockImplementationOnce(async (person) => {
    await ada.run(() => openDoor());
    return block(person);
  });
  await ada.run(begin);
  expect(await signInCode(await local.visitor(), email)).toBeDefined();
});

it("keeps a later removal in force when an old recovery resumes", async () => {
  const email = "tara@pakshi-installation.example";
  const tara = await local.visitor({ email });
  const id = tara.accountId;
  expect.assert(id);
  recover(email);
  const limit = site.rateLimit.bind(site);
  using delayed = vi.spyOn(site, "rateLimit");
  delayed.mockImplementationOnce(async (...args) => {
    await ada.run(() => openDoor());
    expect(await ada.run(() => chooseAdministrator({ id, isOne: false }))).toMatchObject({
      ok: true,
    });
    await remove(id);
    return limit(...args);
  });
  await ada.run(begin);
  expect(await findRemoved(email)).toMatchObject({ open: null });
});
