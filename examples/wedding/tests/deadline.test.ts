import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { openInvitation, sendAnswers } from "../src/calls";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2027-05-01" });
afterAll(() => local.stop());

it("keeps both bus seats and the child's dinner when a parent changes the last day's RSVP", async () => {
  const guest = await local.visitor();
  const { id } = await guest.run(() => site.system.data.households.create({ name: "Frasers" }));
  await local.press("households", "add-guests", id, {
    people: [
      { name: "Iona", age: "Adult" },
      { name: "Eilidh", age: "Child" },
    ],
  });
  const household = await guest.run(() =>
    site.system.data.households.get({ id }, { withPrivate: true }),
  );
  expect.assert(household);
  const { token } = household.link;
  const read = () => guest.run(() => openInvitation({ token }));
  const reply = async (main: "Trout" | "Vegan", allergies: string) => {
    const { version, guests } = await read();
    return guest.run(() =>
      sendAnswers({
        token,
        version,
        guests: guests.map(({ id, version, age }) => ({
          version,
          guestId: id,
          wedding: "Yes",
          walk: "No",
          bus: true,
          main,
          allergies: age === "Adult" ? allergies : null,
        })),
      }),
    );
  };

  expect(await reply("Trout", "Nuts")).toMatchObject({ ok: true });
  expect(await reply("Vegan", "Nuts and eggs")).toMatchObject({ ok: true });
  expect(await local.report("allergies")).toMatchObject([
    { name: "Iona", table: "No table yet", dinner: "Vegan", allergies: "Nuts and eggs" },
  ]);

  await local.advance("1 day");
  expect(await reply("Trout", "Nothing")).toMatchObject({ code: "closed" });
  expect(await read()).toMatchObject({
    mayAnswer: false,
    busSeatsLeft: 46,
    guests: [
      { name: "Iona", dinner: "Vegan", allergies: "Nuts and eggs", bus: true },
      { name: "Eilidh", dinner: "Children's dinner", bus: true },
    ],
  });
});
