import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { addPhoto, openPhotos } from "../src/calls";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2027-06-19" });
afterAll(() => local.stop());
const guest = await local.visitor();

it("opens uploads on the wedding day and shares the album only with invited households", async () => {
  async function invite(name: string) {
    const { id } = await guest.run(() => site.system.data.households.create({ name }));
    const household = await guest.run(() =>
      site.system.data.households.get({ id }, { withPrivate: true }),
    );
    expect.assert(household);
    return household.link.token;
  }
  const token = await invite("Menons");
  const other = await invite("Frasers");
  const pixel = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  );
  const photo = new File([pixel], "dance.png", { type: "image/png" });
  const add = (link = token) => guest.run(() => addPhoto({ token: link, photo }));
  expect(await add()).toMatchObject({ code: "too_early" });
  await local.advance(new Date("2027-06-19T23:00:00Z"));
  expect(await add()).toMatchObject({ ok: true });
  expect((await guest.run(() => openPhotos({ token: other }))).photos).toMatchObject([
    { from: "Menons" },
  ]);
  await expect(guest.run(() => openPhotos({ token: "a-guess" }))).rejects.toMatchObject({
    isNotFound: true,
  });
  expect(await add("a-guess")).toMatchObject({ code: "not_found" });
});
