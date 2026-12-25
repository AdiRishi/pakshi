import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { readInvitation, saveAnswers } from "../src/invitation";
import { readPhotos, savePhoto } from "../src/photos";
import { site } from "../src/site";

const local = await startTestSite(site);
afterAll(() => local.stop());
const guest = await local.visitor();

const today = await guest.run(async () => site.today());
await local.publish(
  "settings",
  { replyUntil: inDays(9), photosFrom: inDays(12) },
  { language: "en" },
);
const { id: homeId } = await local.publish("home", {}, { language: "en" });

function inDays(days: number) {
  return Temporal.PlainDate.from(today).add({ days }).toString();
}

const addHousehold = (values: Parameters<typeof site.data.households.create>[0]) =>
  guest.run(() => site.data.households.create(values));

const tokenIn = (text: string) => /\/invitation\/(\S+)/.exec(text)?.[1] ?? "";

const answer = { wedding: "Yes", walk: "Yes", main: "Trout", bus: false } as const;

it("invites every household, reminds only those who are silent, once, and then closes", async () => {
  const nowaks = await addHousehold({
    name: "Nowakowie",
    email: "nowak@example.com",
    language: "Polish",
  });
  const frasers = await addHousehold({ name: "Frasers", email: "fraser@example.com" });
  await addHousehold({ name: "Grandmother", language: "Polish" });
  await local.press("households", "add-guests", nowaks.id, {
    people: [
      { name: "Anna", age: "Adult" },
      { name: "Staś", age: "Baby" },
    ],
  });
  await local.press("households", "add-guests", frasers.id, {
    people: [{ name: "Iona", age: "Adult" }],
  });
  for (const _ of [1, 2]) await local.press("home", "send-invitations", homeId);

  const invitations = await local.emails();
  expect(invitations.map(({ to }) => to).toSorted()).toEqual([
    "fraser@example.com",
    "nowak@example.com",
  ]);
  const token = tokenIn(invitations.find(({ to }) => to === "fraser@example.com")?.text ?? "");
  const reply = (allergies: string) =>
    guest.run(async () => {
      const { guests } = await readInvitation(token);
      return saveAnswers(token, {
        song: "Shout",
        guests: guests.map(({ id }) => ({ ...answer, id, allergies })),
      });
    });
  expect(await reply("Nuts")).toBe("saved");

  await local.advance("9 days");
  const reminders = (await local.emails()).slice(2);
  expect(reminders).toMatchObject([{ to: "nowak@example.com" }]);
  expect(reminders[0]?.text).toContain("Dzień dobry, Nowakowie");
  expect(await reply("Nuts and eggs")).toBe("saved");

  await local.advance("1 days");
  expect(await reply("Nothing")).toBe("closed");
  expect(await local.report("allergies")).toMatchObject([
    { name: "Iona", table: "No table yet", dinner: "Trout", allergies: "Nuts and eggs" },
  ]);
});

it("shows photos only to somebody with a link", async () => {
  const { id } = await addHousehold({ name: "Menons" });
  const household = await guest.run(() => site.data.households.get(id, { withPrivate: true }));
  const token = household?.link.token ?? "";
  const pixel = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  );
  const add = () =>
    guest.run(() => savePhoto(token, new File([pixel], "dance.png", { type: "image/png" })));
  expect(await add()).toBe("refused");
  await local.advance("3 days");
  expect(await add()).toBe("saved");
  expect((await guest.run(() => readPhotos(token))).photos).toMatchObject([{ from: "Menons" }]);
  await expect(guest.run(() => readPhotos("a-guess"))).rejects.toMatchObject({ isNotFound: true });
  await expect(guest.run(() => savePhoto("a-guess", new File([], "x")))).rejects.toMatchObject({
    isNotFound: true,
  });
});
