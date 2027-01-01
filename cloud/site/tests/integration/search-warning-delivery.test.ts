import type { SearchWarning } from "@repo/cloud-projects";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { warnAboutSearch } from "../../src/installation/search-warnings";
import { chooseAdministrator, openOrganization, setRole } from "../../src/pages/people";
import { site } from "../../src/site";
import { invite, join, local, named, openInstallation } from "../cloud";

const { visitor: admin, id: adminId } = await openInstallation();
const messages = async () =>
  (await local.emails()).filter(({ subject }) => subject.includes("Remote search"));
const warn = () => admin.run(warnAboutSearch);

async function siteWarning(name: string) {
  const shop = await invite(name);
  const assignment = await shop.assignment({ ownership: 0 });
  expect.assert(assignment);
  const { projectId, organizationId, ownership, since } = assignment;
  const owner = { projectId, organizationId, ownership, since };
  const until = await admin.run(async () => (await env.ENGINE.searchWarnings()).until);
  const report = (level: SearchWarning, organization: SearchWarning = null) => ({
    until,
    installation: null,
    sites: [{ owner, site: level, organization }],
  });
  return { shop, report };
}

it.each([
  { name: "inks", shared: null },
  { name: "dyes", shared: "near" },
] as const)(
  "sends exhaustion once when the queue loses the 80% acknowledgement for $name",
  async ({ name, shared }) => {
    const { report } = await siteWarning(name);
    using readings = vi.spyOn(env.ENGINE, "searchWarnings");
    readings.mockResolvedValue(report("near", shared));
    {
      const send = site.system.email.send.bind(site.system.email);
      using queue = vi.spyOn(site.system.email, "send");
      queue.mockImplementation(async (message) => {
        await send(message);
        throw new Error("Queue reply lost");
      });
      await warn();
    }
    readings.mockResolvedValue(report("spent", shared));
    await warn();
    await warn();
    const sent = (await messages()).filter(({ text }) => text.includes(name + "-site"));
    for (const address of [named, name + "@example.com"]) {
      const deliveries = sent.filter(({ to }) => to === address);
      expect(deliveries).toHaveLength(2);
      expect(deliveries[0]?.text).toContain("80%");
      expect(deliveries[1]?.text).toContain("monthly limit reached");
      expect(deliveries[1]?.text).not.toContain("80%");
    }
  },
);

it("rechecks operator and owner roles after waiting for an earlier recipient", async () => {
  const { shop, report } = await siteWarning("studio");
  const { visitor, organizationId: organization } = shop;
  const peer = await local.visitor({ email: "second@example.com" });
  const peerId = peer.accountId;
  expect.assert(peerId);
  expect(await admin.run(() => chooseAdministrator({ id: peerId, isOne: true }))).toMatchObject({
    ok: true,
  });
  const owner = await join(shop, "former@example.com", "owner");
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const member = members.find(({ accountId }) => accountId === owner.id);
  expect.assert(member);
  using readings = vi.spyOn(env.ENGINE, "searchWarnings");
  readings.mockResolvedValue(report("spent"));
  const send = site.system.email.send.bind(site.system.email);
  using queue = vi.spyOn(site.system.email, "send");
  queue.mockImplementationOnce(async (message) => {
    const acting = message.to === named ? admin : peer;
    const id = message.to === named ? peerId : adminId;
    await acting.run(() => chooseAdministrator({ id, isOne: false }));
    await visitor.run(() => setRole({ organization, id: member.id, role: "member" }));
    await send(message);
  });
  await warn();
  const recipients = (await messages())
    .filter(({ text }) => text.includes("studio-site"))
    .map(({ to }) => to);
  expect(recipients).toContain("studio@example.com");
  expect(recipients).not.toContain("former@example.com");
  expect(recipients.filter((to) => to === named || to === "second@example.com")).toHaveLength(1);
});
