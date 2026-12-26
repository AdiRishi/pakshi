import { expect, it } from "vitest";

import { listDeeds } from "../src/deeds/list";
import { describeDeed } from "../src/deeds/words";
import { findVisitor, openProjects } from "../src/pages";
import { openPerson } from "../src/people/list";
import { invitePerson, setAdministrator } from "../src/people/members";
import { openProjectFor } from "../src/people/people";
import { removeAddress } from "../src/people/removal";
import { connectDomain } from "../src/projects/domains";
import { saveSecrets } from "../src/projects/secrets";
import { site } from "../src/site";
import { invite, join, local, openInstallation, outside } from "./cloud";

const {
  visitor: ada,
  id: adaId,
  by: asAdministrator,
  remove,
  findRemoved,
  linesAbout,
} = await openInstallation();

it("keeps somebody out who comes with another address of their mailbox, or after their account was erased", async () => {
  // As long as there is one team, a newcomer gets into it.
  const comesIn = async (email: string) => {
    const visitor = await local.visitor({ email });
    const { signedIn } = await visitor.run(() => findVisitor());
    return { id: visitor.accountId ?? "", signedIn };
  };
  const zoe = await comesIn("zoe@arishi.dev");
  expect(zoe.signedIn).toBe(true);
  await remove(zoe.id);
  await expect(local.visitor({ email: "zoe+site@arishi.dev" })).rejects.toThrow("blocked");

  await ada.run(() =>
    site.system.data.removals.create({
      person: "erased",
      name: null,
      addresses: [{ email: "yan@arishi.dev" }],
      accounts: [{ account: "erased" }],
      by: "ada@acme.example",
      at: site.now(),
    }),
  );
  expect(await comesIn("Yan+2@arishi.dev")).toMatchObject({ signedIn: false });
  await expect(local.visitor({ email: "yan@arishi.dev" })).rejects.toThrow("blocked");
});

it("removes an address whose owner has deleted their account", async () => {
  const lead = await invite("leaves");
  await lead.deploy("one");
  const mia = await join(lead, "mia@example.com", "developer");
  await outside({ staff: ["mia@example.com", "owner@example.com"] });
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
  const own = ada.run(() => removeAddress(by, "ada+me@acme.example"));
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
  expect(await back.run(() => openProjects())).toMatchObject({
    teams: [{ id: lead.teamId, isLead: false }],
  });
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
  const about = items.filter((one) => one.about?.startsWith("lea.w@")).map(describeDeed);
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
  const invited = [{ email: "u@home.example", by: "una@example.com" }];
  globalThis.fetch = async (input, init) =>
    new Request(input).url.includes("knows-site.studio.example/deploy/staff/remove")
      ? Response.json({ removed: ["una@example.com"], hasOwner: true, invited })
      : works(input, init);
  await remove(una.id);
  await local.advance("0 minutes");
  globalThis.fetch = works;
  const person = await ada.run(() => openPerson(una.id));
  expect(person.known.map(describeDeed)).toEqual([
    "Made a link that signs in as client@home.example on knows-site",
  ]);
  expect(person.invited).toEqual([{ email: "u@home.example", project: "knows-site" }]);
});
