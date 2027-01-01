import { NoProject } from "@repo/cloud-contract";
import { day } from "@repo/definition/time";
import { expect, it, vi } from "vitest";

import { markDifferences } from "../../src/installation/reconcile";
import { openOrganizationFor } from "../../src/people/people";
import { connectDomain } from "../../src/projects/domains";
import { addProject } from "../../src/projects/projects";
import {
  cancelDeletion,
  deleteForGood,
  deleteProject,
  start,
  takeOffline,
} from "../../src/projects/wanted";
import { site } from "../../src/site";
import { invite, local, outside } from "../cloud";

it("takes a deleted project offline at once, and its data after a week", async () => {
  const tom = await invite("tom");
  const { params, ask, visitor, organizationId, accountId } = tom;
  const remove = async () => {
    const { dataGoesAt } = await ask((cloud) => cloud.deletion.start({ params }));
    await local.advance("0 minutes");
    return dataGoesAt;
  };
  await tom.deploy("one");

  await remove();
  expect(await tom.page()).toBeNull();
  await expect(tom.deploy("two")).rejects.toThrow("is deleted");
  await local.advance("20 minutes");
  const project = await tom.opened();
  await visitor.run(() => cancelDeletion(project));
  await local.advance("0 minutes");
  expect(await tom.page()).toBe("one");
  expect(await tom.assignment({ ownership: 0 })).toMatchObject({ until: null });

  const now = await visitor.run(async () => site.now());
  using clock = vi.spyOn(site, "now");
  clock.mockReturnValue(now);
  const deadline = await remove();
  expect(deadline.getTime()).toBe(now.getTime() + 7 * day);
  await outside({
    webhooks: {
      project: params.project,
      entries: [{ provider: "Stripe", account: "acct_1", url: "https://tom-site.example/hook" }],
    },
  });
  clock.mockReturnValue(new Date(deadline.getTime() - 1));
  await visitor.run(deleteForGood);
  await local.advance("0 minutes");
  expect(await tom.status()).toMatchObject({ dataGoesAt: deadline });
  expect(await tom.assignment({ ownership: 0 })).toMatchObject({ until: null });
  clock.mockReturnValue(deadline);
  // Let the hourly cleanup run with the site clock at the deadline.
  await local.advance("62 minutes");
  await expect(tom.status()).rejects.toThrow(NoProject);
  const retired = await tom.assignment({ ownership: 0 });
  expect.assert(retired?.until);
  expect(await tom.assignment({ at: retired.since })).toMatchObject({ organizationId });
  expect(await tom.assignment({ at: retired.until })).toBeNull();
  const told = (await local.emails()).filter(({ subject }) => subject.includes("is deleted"));
  expect(told).toEqual([
    expect.objectContaining({
      to: "tom@example.com",
      text: expect.stringContaining("https://tom-site.example/hook"),
    }),
  ]);
  const again = visitor.run(async () =>
    addProject(await openOrganizationFor(accountId, organizationId, "owner"), "tom-site", "asia"),
  );
  await expect(again).rejects.toThrow("is taken");
});

it.each(["taken offline", "deleted"] as const)(
  "still gets %s when a look at its domain writes to the site in the same moment",
  async (how) => {
    const name = how === "deleted" ? "plum" : "pear";
    const tree = await invite(name);
    await tree.deploy("one");
    const project = await tree.opened();
    const domains = await tree.opened("domains.manage");
    const hostname = `www.${name}.example`;
    const connect = () => connectDomain(domains, hostname, true);
    const { records } = await tree.visitor.run(connect);
    await outside({ records: records.filter(({ type }) => type === "TXT") });
    await tree.visitor.run(connect);
    await outside({ hostnames: "active" });
    const dataGoesAt = await tree.visitor.run(async () => {
      const batch = site.system.batch.bind(site.system);
      using saving = vi.spyOn(site.system, "batch");
      saving.mockImplementation(async (write, options) => {
        if (options?.ifAccountsActive?.some(({ id }) => id === tree.accountId)) {
          saving.mockRestore();
          await connect();
        }
        return batch(write, options);
      });
      if (how === "deleted") return await deleteProject(project);
      await takeOffline(project, "");
      return null;
    });
    // The domain change can still hold the deployment lease when the next run starts.
    await local.advance("6 minutes");
    expect(await tree.page()).toBeNull();
    expect(await tree.status()).toMatchObject({
      address: `https://${hostname}`,
      dataGoesAt,
      takenOffline: how === "deleted" ? null : { by: "pear@example.com" },
    });
  },
);

it("finishes deleting a site whose restored assignment conflicts with the host", async () => {
  const shop = await invite("tulip");
  await shop.deploy("one");
  const original = await shop.assignment({ ownership: 0 });
  expect.assert(original);
  await local.advance("1 minute");
  await shop.visitor.run(async () => {
    await site.system.data.projectOwnerships.update(original.id, { since: site.now() });
    await markDifferences();
  });
  await shop.ask((cloud) => cloud.deletion.start({ params: shop.params }));
  await local.advance("0 minutes");
  await shop.visitor.run(() =>
    start(shop.projectId, { dataGoesAt: new Date(site.now().getTime() + 60_000) }),
  );
  await local.advance("2 minutes");
  await shop.visitor.run(deleteForGood);
  await local.advance("0 minutes");
  await expect(shop.status()).rejects.toThrow(NoProject);
  expect((await shop.assignment({ ownership: 0 }))?.until).toBeInstanceOf(Date);
});
