import { NotNow } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { readDeeds } from "../../src/pages/installation";
import { openPerson } from "../../src/people/list";
import { invitePerson, setAdministrator } from "../../src/people/members";
import { openAsAdministrator, openProjectFor } from "../../src/people/people";
import { removeAddress } from "../../src/people/removal";
import { connectDomain } from "../../src/projects/domains";
import { saveSecrets } from "../../src/projects/secrets";
import { site } from "../../src/site";
import {
  activity,
  before,
  changeAddress,
  intercept,
  invite,
  join,
  local,
  openInstallation,
  sitesOf,
} from "../cloud";

const { visitor: ada, by: asAdministrator, remove, findRemoved } = await openInstallation();

it("keeps somebody out who comes with another address of their mailbox, or after their account was erased", async () => {
  const comesIn = async (email: string) => {
    const visitor = await local.visitor({ email });
    const { signedIn } = await visitor.run(() => openDoor());
    return { id: visitor.accountId ?? "", signedIn };
  };
  const zoe = await comesIn("zoe@pakshi-installation.example");
  expect(zoe.signedIn).toBe(true);
  await remove(zoe.id);
  await expect(local.visitor({ email: "zoe+site@pakshi-installation.example" })).rejects.toThrow(
    "blocked",
  );

  await ada.run(() =>
    site.system.data.removals.create({
      person: "erased",
      name: null,
      addresses: [{ email: "yan@pakshi-installation.example" }],
      accounts: [{ account: "erased" }],
      isEverywhere: false,
      by: "ada@acme.example",
      at: site.now(),
    }),
  );
  expect(await comesIn("Yan+2@pakshi-installation.example")).toMatchObject({ signedIn: false });
  await expect(local.visitor({ email: "yan@pakshi-installation.example" })).rejects.toThrow(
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
  const inviteTo = (organizationId: string) =>
    ada.run(() =>
      invitePerson(by, {
        email: "ivy@example.com",
        isAdministrator: false,
        organization: { id: organizationId, role: "developer" },
      }),
    );
  await expect(inviteTo(crypto.randomUUID())).rejects.toThrow("aren't in this organization");
  expect(await findRemoved("ivy@example.com")).toBeDefined();
  await expect(local.visitor({ email: "ivy@example.com" })).rejects.toThrow("blocked");

  const kai = await local.visitor({ email: "kai.i@acme.example" });
  await ada.run(() => setAdministrator(by, kai.accountId ?? "", true));
  const kais = await kai.run(() => openAsAdministrator({ id: kai.accountId ?? "" }));
  await ada.run(() => setAdministrator(by, kai.accountId ?? "", false));
  const stranger = { email: "private@home.example", isAdministrator: true, organization: null };
  await expect(kai.run(() => invitePerson(kais, stranger))).rejects.toThrow("Only an admin");
  const outsider = await local.visitor({ email: stranger.email });
  expect(await sitesOf(outsider)).toEqual([]);

  await inviteTo(lead.organizationId);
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
  const organization = { id: lead.organizationId, role: "lead" } as const;
  await ada.run(() =>
    invitePerson(by, { email: "web@example.com", isAdministrator: false, organization }),
  );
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
  const ann = await join(lead, "counter+ann@example.com", "developer");
  // Somebody added him in the website's own Studio, and he has never come.
  const ben = await local.visitor({ email: "counter+ben@example.com" });
  await ada.run(() =>
    site.system.data.memberships.create({
      accountId: ben.accountId ?? "",
      organizationId: lead.organizationId,
      role: "lead",
    }),
  );
  await remove(ann.id);
  expect(await ben.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await sitesOf(ben)).toEqual(["shared-site"]);
  expect((await findRemoved("counter+ann@example.com"))?.id).toBe(ann.id);
});

it("gives an address to nobody else while the earlier account can still open a Studio", async () => {
  const lead = await invite("silent");
  await lead.deploy("one");
  const max = await join(lead, "info@example.com", "lead");
  await changeAddress(max.visitor, "max.s@home.example");
  await lead.setStaff("info@example.com", "owner@example.com");
  const recover = intercept(({ url }) =>
    url.includes("silent-site--studio.sites.example")
      ? new Response("no", { status: 500 })
      : undefined,
  );
  await remove(max.id);
  const by = await asAdministrator();
  const inviteNew = () =>
    ada.run(() =>
      invitePerson(by, {
        email: "info@example.com",
        isAdministrator: false,
        organization: { id: lead.organizationId, role: "developer" },
      }),
    );
  await expect(inviteNew()).rejects.toThrow("on the staff of silent-site");
  recover();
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

it("stops after the first secret when the lead loses access during a settings change", async () => {
  const lead = await invite("moment");
  await lead.deploy("one");
  const tom = await join(lead, "tom.m@example.com", "lead");
  const asked = await tom.visitor.run(() =>
    openProjectFor({ id: tom.id }, lead.params.project, "lead"),
  );
  before("/secrets", () => remove(tom.id));
  const secrets = ["ONE_KEY", "TWO_KEY"].map(
    (name) => ({ name, value: "x", reader: "site" }) as const,
  );
  await expect(tom.visitor.run(() => saveSecrets(asked, secrets))).rejects.toThrow("no project");
  await expect(
    tom.visitor.run(() => connectDomain(asked, "www.evil.example", false)),
  ).rejects.toThrow("no project");
  const { ask, params } = lead;
  expect(await ask((cloud) => cloud.secrets.list({ params }))).toMatchObject({ site: ["ONE_KEY"] });
  expect((await ask((cloud) => cloud.domains.list({ params }))).domains).toEqual([]);
  const saved = (await activity(lead)).filter(({ what }) => what === "secret.set");
  expect(saved).toMatchObject([{ about: "ONE_KEY", by: "tom.m@example.com", state: "done" }]);
});

it("leaves no domain or successful connection in the history when DNS refuses the lookup", async () => {
  const lead = await invite("dns");
  await lead.deploy("one");
  const { ask, params } = lead;
  const hostname = "shop.lines.example";
  intercept(({ url }) =>
    new URL(url).hostname === "cloudflare-dns.com"
      ? new Response(null, { status: 503, headers: { "Retry-After": "120" } })
      : undefined,
  );
  await expect(
    ask((cloud) =>
      cloud.domains.connect({ params: { ...params, hostname }, payload: { main: false } }),
    ),
  ).rejects.toThrow(NotNow);
  expect((await ask((cloud) => cloud.domains.list({ params }))).domains).toEqual([]);
  expect((await activity(lead)).filter(({ what }) => what === "domain.connected")).toEqual([]);
});

it("records a role change separately from the original invitation and administrator grant", async () => {
  const lead = await invite("lines");
  const by = await asAdministrator();
  const place = (role: "developer" | "lead") =>
    ada.run(() =>
      invitePerson(by, {
        email: "lea.w@acme.example",
        isAdministrator: true,
        organization: { id: lead.organizationId, role },
      }),
    );
  await place("lead");
  await place("developer");
  const { items } = await ada.run(() =>
    readDeeds({ search: "lea.w@acme.example", area: "people" }),
  );
  expect(
    items.toSorted((a, b) => a.what.localeCompare(b.what)).map(({ what, role }) => [what, role]),
  ).toEqual([
    ["administrator.made", null],
    ["person.invited", "lead"],
    ["person.role", "developer"],
  ]);
});

it("names what a removal can't end", async () => {
  const lead = await invite("knows");
  await lead.deploy("one");
  const una = await join(lead, "una@example.com", "developer");
  await una.ask((cloud) =>
    cloud.data.signInLink({ params: lead.params, payload: { email: "client@home.example" } }),
  );
  const staying = [{ email: "u@home.example", of: "una@example.com", why: "invited" }];
  const recover = intercept(({ url }) =>
    url.includes("knows-site--studio.sites.example/deploy/staff/remove")
      ? Response.json({ removed: ["una@example.com"], hasOwner: true, staying })
      : undefined,
  );
  await remove(una.id);
  await local.advance("0 minutes");
  recover();
  const person = await ada.run(() => openPerson(una.id));
  expect(person.known).toMatchObject([
    { what: "site.sign_in_link", about: "client@home.example", project: "knows-site" },
  ]);
  expect(person.staying).toEqual([
    { email: "u@home.example", why: "invited", project: "knows-site" },
  ]);
});
