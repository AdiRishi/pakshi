import { startTestSite } from "pakshi/testing";
import { afterAll, expect } from "vitest";

import type { Answers } from "../src/answers";
import { openInvitation, sendAnswers } from "../src/calls";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2027-03-01" });
afterAll(() => local.stop());
export const guest = await local.visitor();

export const yes = {
  wedding: "Yes",
  walk: "No",
  main: "Vegan",
  allergies: "",
  bus: false,
} as const;

/** Makes a household, and answers for all of it with its own link. */
export function invite(name: string, people: number) {
  return guest.run(async () => {
    const { id } = await site.system.data.households.create({
      name,
      invitedTo: ["wedding", "walk"],
    });
    const ids = await site.system.batch((data) =>
      Array.from({ length: people }, (_, place) =>
        data.guests.create({ householdId: id, name: `${name} ${place + 1}` }),
      ),
    );
    const household = await site.system.data.households.get({ id }, { withPrivate: true });
    expect.assert(household);
    const { token } = household.link;
    return {
      ids,
      token,
      answer: (reply: (place: number) => Omit<Answers["guests"][number], "guestId"> = () => yes) =>
        guest.run(() =>
          sendAnswers({
            token,
            guests: ids.map((guestId, place) => ({ guestId, ...reply(place) })),
          }),
        ),
      read: () => guest.run(() => openInvitation({ token })),
    };
  });
}
