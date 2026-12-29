import { expect, it } from "vitest";

import { member, minutes } from "../../src/minutes";
import { site } from "../../src/site";
import { local } from "../local";

it("keeps only the gifted download after membership expires and closes its URL when the gift ends", async () => {
  const reader = await local.visitor({ email: "jo@example.com" });
  const { accountId } = reader;
  expect.assert(accountId);
  const publish = (title: string) =>
    local.publish("minutes", {
      title,
      copy: new File([title], "minutes.pdf", { type: "application/pdf" }),
    });
  const april = await publish("April minutes");
  const may = await publish("May minutes");
  const open = () => reader.run(() => minutes());
  const gift = { accountId, opens: { minutes: april.id } };
  const page = await reader.fetch("/minutes");
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("April minutes");
  expect((await open()).map(({ url }) => url)).toEqual([null, null]);

  await reader.run(async () => {
    await site.system.access.give(gift);
    await site.system.access.give({
      accountId,
      opens: { minutes: "all" },
      until: site.at("2027-04-21", "10:00"),
    });
  });
  expect(await reader.run(() => member())).toBe(true);
  const mayUrl = (await open()).find(({ id }) => id === may.id)?.url;
  expect.assert(mayUrl);
  expect(await (await reader.fetch(mayUrl)).text()).toBe("May minutes");

  await local.advance("2 days");
  expect(await reader.run(() => member())).toBe(false);
  expect((await reader.fetch(mayUrl)).ok).toBe(false);
  const remaining = await open();
  expect(remaining.find(({ id }) => id === may.id)?.url).toBeNull();
  const aprilUrl = remaining.find(({ id }) => id === april.id)?.url;
  expect.assert(aprilUrl);
  expect(await (await reader.fetch(aprilUrl)).text()).toBe("April minutes");

  await reader.run(() => site.system.access.end(gift));
  expect((await reader.fetch(aprilUrl)).ok).toBe(false);
  expect((await open()).map(({ url }) => url)).toEqual([null, null]);
});
