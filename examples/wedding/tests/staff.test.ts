import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { openInvitation, sendAnswers } from "../src/calls";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2027-04-20" });
afterAll(() => local.stop());
const guest = await local.visitor();

const { id: homeId } = await local.publish("home", {}, { language: "en" });

const addHousehold = (values: Parameters<typeof site.system.data.households.create>[0]) =>
  guest.run(() => site.system.data.households.create(values));

function tokenIn(text: string | undefined) {
  const token = /\/invitation\/(\S+)/.exec(text ?? "")?.[1];
  expect.assert(token);
  return token;
}

it("invites each household once and reminds only those still waiting to reply", async () => {
  const nowaks = await addHousehold({
    name: "Nowakowie",
    email: "nowak@example.com",
    language: "Polish",
  });
  const frasers = await addHousehold({ name: "Frasers", email: "fraser@example.com" });
  await addHousehold({ name: "Grandmother", language: "Polish" });
  await addHousehold({ name: "Without people", email: "empty@example.com" });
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
  const token = tokenIn(invitations.find(({ to }) => to === "fraser@example.com")?.text);
  const { version, guests } = await guest.run(() => openInvitation({ token }));
  expect(
    await guest.run(() =>
      sendAnswers({
        token,
        version,
        guests: guests.map(({ id, version }) => ({
          guestId: id,
          version,
          wedding: "No",
          walk: "No",
        })),
      }),
    ),
  ).toMatchObject({ ok: true });

  await local.advance(new Date("2027-04-24T08:59:00Z"));
  expect(await local.emails()).toHaveLength(2);
  await local.advance(new Date("2027-05-01T12:00:00Z"));
  const reminders = (await local.emails()).slice(2);
  expect(reminders).toMatchObject([{ to: "nowak@example.com" }]);
  expect(reminders[0]?.text).toContain("Dzień dobry, Nowakowie");
  const reminder = tokenIn(reminders[0]?.text);
  expect(reminder).toBe(tokenIn(invitations.find(({ to }) => to === "nowak@example.com")?.text));
  expect(await guest.run(() => openInvitation({ token: reminder }))).toMatchObject({
    name: "Nowakowie",
    language: "pl",
  });
});
