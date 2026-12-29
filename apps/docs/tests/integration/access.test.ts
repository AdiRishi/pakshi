import { expect, it } from "vitest";

import { document, member } from "../../src/minutes";
import { site } from "../../src/site";
import { local } from "../local";

it("keeps a separate gift when membership expires and closes the download when both end", async () => {
  const reader = await local.visitor({ email: "jo@example.com" });
  const { accountId } = reader;
  expect.assert(accountId);
  const { id } = await local.publish("minutes", {
    title: "April minutes",
    copy: new File(["Meeting on Friday"], "minutes.pdf", { type: "application/pdf" }),
  });
  const open = () => reader.run(() => document({ id }));
  expect(await open()).toEqual({ title: "April minutes", url: null });
  await reader.run(async () => {
    const access = site.system.access;
    await access.give({
      accountId,
      opens: { minutes: "all" },
      until: site.at("2027-04-21", "10:00"),
    });
    await access.give({ accountId, opens: { minutes: id } });
    expect(await member()).toBe(true);
  });
  await local.advance("2 days");
  expect(await reader.run(() => member())).toBe(false);
  const paper = await open();
  expect.assert(paper?.url);
  expect(await (await reader.fetch(paper.url)).text()).toBe("Meeting on Friday");
  await reader.run(() => site.system.access.end({ accountId, opens: { minutes: id } }));
  expect((await reader.fetch(paper.url)).ok).toBe(false);
  expect(await open()).toMatchObject({ url: null });
});
