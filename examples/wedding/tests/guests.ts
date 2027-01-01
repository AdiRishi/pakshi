import { startTestSite } from "pakshi/testing";
import { afterAll, expect } from "vitest";

import type { Answers } from "../src/answers";
import { openInvitation, sendAnswers } from "../src/calls";
import { site } from "../src/site";

type Reply = Omit<Answers["guests"][number], "guestId" | "version">;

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
    await site.system.batch((data) => {
      for (let place = 1; place <= people; place++)
        data.guests.create({ householdId: id, name: `${name} ${place}` });
    });
    const household = await site.system.data.households.get({ id }, { withPrivate: true });
    expect.assert(household);
    const { token } = household.link;
    const read = () => guest.run(() => openInvitation({ token }));
    return {
      token,
      read,
      answer: async (reply: (place: number) => Reply = () => yes) => {
        const { version, guests } = await read();
        return guest.run(() =>
          sendAnswers({
            token,
            version,
            guests: guests.map(({ id, version }, place) => ({
              guestId: id,
              version,
              ...reply(place),
            })),
          }),
        );
      },
    };
  });
}
