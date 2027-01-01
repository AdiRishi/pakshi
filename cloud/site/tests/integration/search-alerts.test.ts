import type { SearchWarning } from "@repo/cloud-projects";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { warnAboutSearch } from "../../src/installation/search-warnings";
import { readDeeds } from "../../src/pages/installation";
import { moveToOrganization, takeSite } from "../../src/pages/site";
import { site } from "../../src/site";
import { invite, local, named, openInstallation, reviewOffer } from "../cloud";

const { visitor: admin } = await openInstallation();
async function watchMessages() {
  const before = (await local.emails()).length;
  return async () =>
    (await local.emails()).slice(before).filter(({ subject }) => subject.includes("Remote search"));
}

const searchHistory = async () =>
  (await admin.run(() => readDeeds({ area: "installation" }))).items.filter(({ what }) =>
    what.startsWith("limits.search"),
  );
const warn = () => admin.run(warnAboutSearch);

async function ownerOf(shop: Awaited<ReturnType<typeof invite>>, ownership = 0) {
  const current = await shop.assignment({ ownership });
  expect.assert(current);
  const { projectId, organizationId, since } = current;
  return { projectId, organizationId, since, ownership };
}

it("groups three limits, survives a lost queue reply and sends exhaustion only once", async () => {
  const seller = await invite("clay");
  const second = await invite("glass");
  const owner = await ownerOf(seller);
  const other = await ownerOf(second);
  const messages = await watchMessages();
  const earlier = new Set((await searchHistory()).map(({ id }) => id));
  const history = async () => (await searchHistory()).filter(({ id }) => !earlier.has(id));
  const until = await monthEnd();
  using readings = vi.spyOn(env.ENGINE, "searchWarnings");
  const publish = (level: SearchWarning) =>
    readings.mockResolvedValue({
      until,
      installation: level,
      sites: [
        { owner, site: level, organization: level },
        { owner: other, site: null, organization: null },
      ],
    });
  publish("near");
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementation(async (message) => {
      if (message.to === "clay@example.com") throw new Error("Queue unavailable");
      await send(message);
      if (message.to === named) throw new Error("Queue reply lost");
    });
    await local.advance("5 minutes");
    expect((await messages()).map((m) => m.to).toSorted()).toEqual([named, "glass@example.com"]);
    expect((await history()).map((line) => line.what)).toEqual(Array(3).fill("limits.search_near"));
  }
  await Promise.all([warn(), warn()]);
  await local.advance("5 minutes");
  const first = await messages();
  expect(first.map((m) => m.to).toSorted()).toEqual([
    named,
    "clay@example.com",
    "glass@example.com",
  ]);
  expect(first.find(({ to }) => to === named)?.text).toContain(
    "Site clay-site · at least 80% used",
  );
  expect(first.find(({ to }) => to === "glass@example.com")?.text).not.toContain("clay");
  expect(first.find(({ to }) => to === "clay@example.com")?.text).toContain("Organization of clay");
  publish("spent");
  await Promise.all([warn(), warn()]);
  await warn();
  const secondBatch = (await messages()).slice(first.length);
  expect(secondBatch.map((m) => m.to).toSorted()).toEqual([
    named,
    "clay@example.com",
    "glass@example.com",
  ]);
  expect(secondBatch[0]?.text).toContain("monthly limit reached");
  expect((await history()).map(({ what }) => what).toSorted()).toEqual([
    ...Array(3).fill("limits.search_near"),
    ...Array(3).fill("limits.search_spent"),
  ]);
  publish("near");
  await warn();
  expect(await messages()).toHaveLength(6);
});

async function monthEnd() {
  return admin.run(async () => (await env.ENGINE.searchWarnings()).until);
}

it("skips the seller when a transfer finishes while the operator warning is queued", async () => {
  const seller = await invite("paper");
  const buyer = await invite("press");
  await seller.deploy("one");
  const messages = await watchMessages();
  const until = await monthEnd();
  const owner = await ownerOf(seller);
  using readings = vi.spyOn(env.ENGINE, "searchWarnings");
  readings.mockResolvedValue({
    until,
    installation: null,
    sites: [{ owner, site: "spent", organization: null }],
  });
  {
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockRejectedValue(new Error("Queue unavailable"));
    await warn();
  }
  expect(
    await seller.visitor.run(() =>
      moveToOrganization({ name: seller.params.project, organization: "Organization of press" }),
    ),
  ).toMatchObject({ ok: true });
  const offer = await reviewOffer(buyer, seller);
  await local.advance("1 minute");
  {
    const send = site.system.email.send.bind(site.system.email);
    using queue = vi.spyOn(site.system.email, "send");
    queue.mockImplementationOnce(async (message) => {
      await buyer.visitor.run(() => takeSite(offer));
      await send(message);
    });
    await warn();
  }
  const current = await ownerOf(seller, 1);
  expect(current.organizationId).toBe(buyer.organizationId);
  await warn();
  expect((await messages()).map(({ to }) => to)).toEqual([named]);
  readings.mockResolvedValue({
    until,
    installation: null,
    sites: [{ owner: current, site: "spent", organization: null }],
  });
  await warn();
  expect((await messages()).map((m) => m.to).toSorted()).toEqual([named, "press@example.com"]);
});

it("covers a burst through both thresholds in one digest and avoids a late 80% reminder", async () => {
  const shop = await invite("wood");
  const owner = await ownerOf(shop);
  const until = await monthEnd();
  const messages = await watchMessages();
  using readings = vi.spyOn(env.ENGINE, "searchWarnings");
  const publish = (level: SearchWarning) =>
    readings.mockResolvedValue({
      until,
      installation: null,
      sites: [{ owner, site: level, organization: null }],
    });
  publish("spent");
  await warn();
  const sent = await messages();
  expect(sent.map(({ to }) => to).toSorted()).toEqual([named, "wood@example.com"]);
  expect(sent[0]?.text).toContain("at least 80% used, monthly limit reached");
  publish("near");
  await warn();
  expect(await messages()).toHaveLength(2);
});
