import type { TestVisitor } from "pakshi/testing";
import { expect, it } from "vitest";

import { listDeeds } from "../src/deeds/list";
import { describeDeed } from "../src/deeds/words";
import { openDoor } from "../src/pages/frame";
import { openPerson } from "../src/people/list";
import { invitePerson, setAdministrator } from "../src/people/members";
import { openProjectFor } from "../src/people/people";
import { removeAddress } from "../src/people/removal";
import { connectDomain } from "../src/projects/domains";
import { saveSecrets } from "../src/projects/secrets";
import { site } from "../src/site";
import { before, invite, join, local, openInstallation, sitesOf } from "./cloud";

const {
  visitor: ada,
  id: adaId,
  by: asAdministrator,
  remove,
  findRemoved,
  linesAbout,
} = await openInstallation();

/** Gives an account another address on Pakshi's own page, with the code that goes there. */
async function changeAddress(visitor: TestVisitor, email: string) {
  const origin = await visitor.run(async () => new URL(site.url("/")).origin);
  const post = (path: `/${string}`, body: Record<string, string>) =>
    visitor.fetch(path, {
      method: "POST",
      body: new URLSearchParams(body),
      headers: { Origin: origin },
    });
  await post("/pakshi/account/email", { email });
  await local.advance("0 minutes");
  const sent = (await local.emails()).findLast(({ to }) => to === email);
  const code = /\d{4} \d{4}/u.exec(sent?.text ?? "")?.[0] ?? "";
  await post("/pakshi/account/email/code", { email, code });
}

it("keeps somebody out who comes with another address of their mailbox, or after their account was erased", async () => {
  // As long as there is one team, a newcomer gets into it.
  const comesIn = async (email: string) => {
    const visitor = await local.visitor({ email });
    const { signedIn } = await visitor.run(() => openDoor());
    return { id: visitor.accountId ?? "", signedIn };
  };
  const zoe = await comesIn("zoe@pakshi-organization.example");
  expect(zoe.signedIn).toBe(true);
  await remove(zoe.id);
  await expect(local.visitor({ email: "zoe+site@pakshi-organization.example" })).rejects.toThrow(
    "blocked",
  );

  await ada.run(() =>
    site.system.data.removals.create({
      person: "erased",
      name: null,
      addresses: [{ email: "yan@pakshi-organization.example" }],
      accounts: [{ account: "erased" }],
      isEverywhere: false,
      by: "ada@acme.example",
      at: site.now(),
    }),
  );
  expect(await comesIn("Yan+2@pakshi-organization.example")).toMatchObject({ signedIn: false });
  await expect(local.visitor({ email: "yan@pakshi-organization.example" })).rejects.toThrow(
    "blocked",
  );
});

it("removes an address whose owner has deleted their account", async () => {
  const lead = await invite("leaves");
  await lead.deploy("one");
  const mia = await join(lead, "mia@example.com", "developer");
  await lead.setStaff("mia@example.com", "owner@example.com");
  const origin = await mia.visitor.run(async () => new URL(site.url("/")).origin);
  await mia.visitor.fetch("/pakshi/account/delete", {
    method: "POST",
    body: new URLSearchParams(),
    headers: { Origin: origin },
  });
  expect(await ada.run(() => site.system.accounts.get({ id: mia.id }))).toBeNull();
  const by = await asAdministrator();
  await ada.run(() => removeAddress(by, "mia@example.com"));
  await local.advance("1 minute");
  expect((await findRemoved("mia@example.com"))?.open).toBeNull();
  expect(await lead.isOnStaff("mia@example.com")).toBe(false);
  const own = ada.run(() => removeAddress(by, "ada@acme.example"));
  await expect(own).rejects.toThrow("can't remove yourself");
});

it("lets nobody in with an invitation that is refused, and everybody with one that isn't", async () => {
  const lead = await invite("invites");
  const ivy = await join(lead, "ivy@example.com", "developer");
  await remove(ivy.id);
  const by = await asAdministrator();
  const inviteTo = (teamId: string) =>
    ada.run(() =>
      invitePerson(by, {
        email: "ivy@example.com",
        isAdministrator: false,
        team: { id: teamId, role: "developer" },
      }),
    );
  await expect(inviteTo(crypto.randomUUID())).rejects.toThrow("aren't in this team");
  expect(await findRemoved("ivy@example.com")).toBeDefined();
  await expect(local.visitor({ email: "ivy@example.com" })).rejects.toThrow("blocked");

  const kai = await local.visitor({ email: "kai.i@acme.example" });
  await ada.run(() => setAdministrator(by, kai.accountId ?? "", true));
  const kais = { ...by, right: { ...by.right, id: "gone" } };
  const stranger = { email: "private@home.example", isAdministrator: true, team: null };
  await expect(kai.run(() => invitePerson(kais, stranger))).rejects.toThrow("Only an admin");
  await expect(local.visitor({ email: stranger.email })).resolves.toBeDefined();

  await inviteTo(lead.teamId);
  expect(await findRemoved("ivy@example.com")).toBeUndefined();
  const back = await local.visitor({ email: "ivy@example.com" });
  expect(await sitesOf(back)).toEqual(["invites-site"]);
});

it("invites whoever has the address now, and leaves a removed person out who had it before", async () => {
  const lead = await invite("desk");
  await lead.deploy("one");
  const max = await join(lead, "web@example.com", "lead");
  await changeAddress(max.visitor, "max.b@home.example");
  await remove(max.id);

  const by = await asAdministrator();
  const team = { id: lead.teamId, role: "lead" } as const;
  await ada.run(() => invitePerson(by, { email: "web@example.com", isAdministrator: false, team }));
  const nia = await local.visitor({ email: "web@example.com" });
  expect(nia.accountId).not.toBe(max.id);
  expect(await sitesOf(nia)).toEqual(["desk-site"]);
  await expect(local.visitor({ email: "max.b@home.example" })).rejects.toThrow("blocked");
  expect(await findRemoved("max.b@home.example")).toBeDefined();
  // Her account in a Studio stays when everything about him is looked at once more.
  await lead.setStaff("web@example.com", "owner@example.com");
  await remove(max.id);
  await local.advance("0 minutes");
  expect(await lead.isOnStaff("web@example.com")).toBe(true);
});

it("removes one of two people who share a mailbox, and names the other", async () => {
  const lead = await invite("shares");
  const [ann, ben] = [
    await join(lead, "office+ann@example.com", "developer"),
    await join(lead, "office+ben@example.com", "developer"),
  ];
  const others = async () => (await ada.run(() => openPerson(ann.id))).sameMailbox;
  expect(await others()).toEqual([{ id: ben.id, name: "office+ben@example.com" }]);
  await remove(ann.id);
  expect(await others()).toEqual([{ id: ben.id, name: "office+ben@example.com" }]);
  expect(await ben.ask((cloud) => cloud.project.status({ params: lead.params }))).toMatchObject({
    name: "shares-site",
  });
  await expect(local.visitor({ email: "office+new@example.com" })).rejects.toThrow("blocked");
});

it("lets in whoever was in the mailbox before, also if they open the website later than the removal", async () => {
  const lead = await invite("shared");
  const ann = await join(lead, "desk+ann@example.com", "developer");
  // Somebody added him in the website's own Studio, and he has never come.
  const ben = await local.visitor({ email: "desk+ben@example.com" });
  await ada.run(() =>
    site.system.data.memberships.create({
      accountId: ben.accountId ?? "",
      teamId: lead.teamId,
      role: "lead",
    }),
  );
  await remove(ann.id);
  expect(await ben.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await sitesOf(ben)).toEqual(["shared-site"]);
  expect((await findRemoved("desk+ann@example.com"))?.id).toBe(ann.id);
});

it("gives an address to nobody else while the earlier account can still open a Studio", async () => {
  const lead = await invite("silent");
  await lead.deploy("one");
  const max = await join(lead, "info@example.com", "lead");
  await changeAddress(max.visitor, "max.s@home.example");
  await lead.setStaff("info@example.com", "owner@example.com");
  const works = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    new Request(input).url.includes("silent-site--studio.sites.example")
      ? new Response("no", { status: 500 })
      : works(input, init);
  await remove(max.id);
  const by = await asAdministrator();
  const inviteNew = () =>
    ada.run(() =>
      invitePerson(by, {
        email: "info@example.com",
        isAdministrator: false,
        team: { id: lead.teamId, role: "developer" },
      }),
    );
  await expect(inviteNew()).rejects.toThrow("on the staff of silent-site");
  globalThis.fetch = works;
  await local.advance("6 minutes");
  await inviteNew();
  expect(await lead.isOnStaff("info@example.com")).toBe(false);
});

it("doesn't go on with a deployment that was stopped while a colleague set its secret", async () => {
  const lead = await invite("while");
  await lead.deploy("one");
  const ann = await join(lead, "ann.s@example.com", "developer");
  const build = await lead.upload("shop");
  await ann.ask((cloud) => cloud.project.deploy({ params: lead.params, payload: { build } }));
  await local.advance("0 minutes");
  const project = await lead.opened();
  before("/secrets", () => remove(ann.id));
  const secret = { name: "WEATHER_KEY", value: "x", reader: "site" } as const;
  await lead.visitor.run(() => saveSecrets(project, [secret]));
  await local.advance("6 minutes");
  expect(await lead.page()).toBe("one");
});

it("changes no secret and no domain for somebody who was removed in that moment", async () => {
  const lead = await invite("moment");
  await lead.deploy("one");
  const tom = await join(lead, "tom.m@example.com", "lead");
  const asked = await tom.visitor.run(() =>
    openProjectFor({ id: tom.id }, lead.params.project, "lead"),
  );
  const works = globalThis.fetch;
  let isRemoved = false;
  // He is removed while the first of two secrets is on its way.
  globalThis.fetch = async (input, init) => {
    if (!isRemoved && new Request(input).url.includes("/secrets")) {
      isRemoved = true;
      await remove(tom.id);
    }
    return works(input, init);
  };
  const secrets = ["ONE_KEY", "TWO_KEY"].map(
    (name) => ({ name, value: "x", reader: "site" }) as const,
  );
  await expect(tom.visitor.run(() => saveSecrets(asked, secrets))).rejects.toThrow("no project");
  globalThis.fetch = works;
  await expect(
    tom.visitor.run(() => connectDomain(asked, "www.evil.example", false)),
  ).rejects.toThrow("no project");
  const lines = await linesAbout(lead);
  expect(lines.filter((line) => line.includes("_KEY") || line.includes("evil"))).toEqual([
    "Set the secret ONE_KEY of moment-site (tom.m@example.com)",
  ]);
});

it("writes no line that isn't true", async () => {
  const lead = await invite("lines");
  await lead.deploy("one");
  const project = await lead.opened();
  const works = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    new Request(input).url.includes("dns")
      ? new Response("no", { status: 500 })
      : works(input, init);
  await expect(
    lead.visitor.run(() => connectDomain(project, "shop.lines.example", false)),
  ).rejects.toThrow("didn't look up");
  globalThis.fetch = works;
  expect((await linesAbout(lead)).filter((line) => line.startsWith("Added"))).toEqual([]);

  const by = await asAdministrator();
  const place = (role: "developer" | "lead") =>
    ada.run(() =>
      invitePerson(by, {
        email: "lea.w@acme.example",
        isAdministrator: true,
        team: { id: lead.teamId, role },
      }),
    );
  await place("lead");
  await place("developer");
  const { items } = await ada.run(() => listDeeds({ person: adaId }));
  const about = items
    .filter((one) => one.about?.startsWith("lea.w@"))
    .map((deed) => describeDeed(deed));
  expect(about.toSorted()).toEqual([
    "Added lea.w@acme.example",
    "Changed the role of lea.w@acme.example: developer",
    "Made lea.w@acme.example an administrator",
  ]);
});

it("names what a removal can't end", async () => {
  const lead = await invite("knows");
  await lead.deploy("one");
  const una = await join(lead, "una@example.com", "developer");
  await una.ask((cloud) =>
    cloud.data.signInLink({ params: lead.params, payload: { email: "client@home.example" } }),
  );
  const works = globalThis.fetch;
  const staying = [{ email: "u@home.example", of: "una@example.com", why: "invited" }];
  globalThis.fetch = async (input, init) =>
    new Request(input).url.includes("knows-site--studio.sites.example/deploy/staff/remove")
      ? Response.json({ removed: ["una@example.com"], hasOwner: true, staying })
      : works(input, init);
  await remove(una.id);
  await local.advance("0 minutes");
  globalThis.fetch = works;
  const person = await ada.run(() => openPerson(una.id));
  expect(person.known.map((deed) => describeDeed(deed))).toEqual([
    "Made a link that signs in as client@home.example on knows-site",
  ]);
  expect(person.staying).toEqual([
    { email: "u@home.example", why: "invited", project: "knows-site" },
  ]);
});
