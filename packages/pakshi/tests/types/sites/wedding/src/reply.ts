import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

async function findHousehold(token: string) {
  await site.rateLimit("open-invitation", { times: 60, per: "hour" });
  const household = await site.data.households.get({ invitation: token });
  if (!household) return null;
  const { replyBy } = await site.data.wedding.get();
  return { household, replyBy, open: !replyBy || site.today() <= replyBy };
}

export const openInvitation = query({
  input: { token: field.text() },
  run: async ({ input }) => {
    const found = await findHousehold(input.token);
    if (!found) return notFound();
    const { household, replyBy, open } = found;
    return { name: household.name, guests: household.guests, replyBy, open };
  },
});

export const reply = action({
  input: {
    token: field.text(),
    answers: field.list({
      fields: {
        guestId: field.text(),
        comesTo: field.select({
          options: ["Mehndi", "Ceremony", "Reception"],
          many: true,
          optional: true,
        }),
        eats: field.select({
          options: ["Vegetarian", "Vegan", "Jain", "Everything"],
          optional: true,
        }),
      },
    }),
  },
  refusals: {
    closed: "It is too late to answer here. Please call us.",
    incomplete: "Reload the invitation and answer for everyone.",
  },
  run: async ({ input, refuse }) => {
    const found = await findHousehold(input.token);
    if (!found) return refuse("not_found");
    if (!found.open) return refuse("closed");
    // The names come from the couple's list, so a guest can't add people.
    const guests = found.household.guests.map((guest) => {
      const answer = input.answers.find(({ guestId }) => guestId === guest.id);
      if (!answer) return refuse("incomplete");
      return { ...guest, comesTo: answer.comesTo, eats: answer.eats };
    });
    await site.system.data.households.update(found.household.id, {
      guests,
      repliedAt: site.now(),
    });
  },
});
