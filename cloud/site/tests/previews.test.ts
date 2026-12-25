import { expect, it } from "vitest";

import { site } from "../src/site";
import { before, invite, local } from "./cloud";

type Person = Awaited<ReturnType<typeof invite>>;

const show = async ({ ask, params, upload }: Person, page: "one" | "two" | "broken") => {
  const build = await upload(page);
  return ask((cloud) => cloud.project.preview({ params, payload: { build } }));
};
const end = ({ ask, params }: Person) => ask((cloud) => cloud.project.endPreview({ params }));
/** What somebody reads who has the link. */
const read = async (address: string) => {
  const answer = await fetch(address);
  return answer.ok ? (await answer.json()).page : null;
};
/** A week is too long for a test, because the clock stops for every job. */
const letItsTimePass = async ({ visitor, projectId }: Person) => {
  await visitor.run(() =>
    site.data.projects.update(projectId, { previewUntil: new Date(site.now().getTime() + 60_000) }),
  );
  await local.advance("1 hours");
};

it("shows a build to whoever has the link, and puts the same one online", async () => {
  const una = await invite("una");
  await expect(show(una, "two")).rejects.toThrow("Deploy it first");
  await una.deploy("one");

  const { address, until } = await show(una, "two");
  expect(Math.round((until.getTime() - Date.now()) / 86_400_000)).toBe(7);
  expect([await read(address), await una.page()]).toEqual(["two", "one"]);
  const { preview } = await una.status();
  expect(preview).toEqual({ address, until, build: expect.any(String) });

  await una.want(preview?.build ?? "");
  await local.advance("0 minutes");
  expect(await una.page()).toBe("two");
  await end(una);
  expect(await read(address)).toBeNull();
  expect((await una.status()).preview).toBeNull();
});

it("ends a preview after its week, and with the project", async () => {
  const wim = await invite("wim");
  await wim.deploy("one");
  const first = await show(wim, "two");
  await letItsTimePass(wim);
  expect([await read(first.address), (await wim.status()).preview]).toEqual([null, null]);

  const second = await show(wim, "two");
  await local.press("projects", "suspend", wim.projectId);
  expect([await read(second.address), (await wim.status()).preview]).toEqual([null, null]);
  await local.press("projects", "bring-back", wim.projectId);
  expect(await read(second.address)).toBeNull();
});

it("leaves no preview behind that was ended while it was made", async () => {
  const yan = await invite("yan");
  await yan.deploy("one");
  const { address } = await show(yan, "one");
  before("/pakshi/release", async () => {
    await yan.visitor.run(() =>
      site.data.projects.update(yan.projectId, { previewUntil: site.now() }),
    );
  });
  await expect(show(yan, "two")).rejects.toThrow("somebody ended it");
  await local.advance("1 hours");
  expect(await read(address)).toBeNull();
});

it("says what is wrong with a preview, which is there all the same", async () => {
  const zak = await invite("zak");
  await zak.deploy("one");
  await expect(show(zak, "broken")).rejects.toThrow("no secrets");
  expect((await zak.status()).preview).toMatchObject({ address: expect.any(String) });
});
