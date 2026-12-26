import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

async function findHousehold(token: string) {
  await site.rateLimit("open-invitation", { times: 60, per: "hour" });
  const household = await site.system.data.households.get({ invitation: token });
  if (!household) throw notFound();
  const { replyBy } = await site.data.wedding.get();
  return { household, replyBy, open: !replyBy || site.today() <= replyBy };
}

export const openInvitation = createServerFn()
  .validator(z.object({ token: z.string() }))
  .handler(async ({ data }) => {
    const { household, replyBy, open } = await findHousehold(data.token);
    return { name: household.name, guests: household.guests, replyBy, open };
  });

const answer = z.object({
  id: z.string(),
  comesTo: z.array(z.enum(["Mehndi", "Ceremony", "Reception"])),
  eats: z.enum(["Vegetarian", "Vegan", "Jain", "Everything"]).nullable(),
});

export const reply = createServerFn({ method: "POST" })
  .validator(z.object({ token: z.string(), answers: z.array(answer) }))
  .handler(async ({ data }) => {
    const { household, open } = await findHousehold(data.token);
    if (!open) return "closed";
    // The names come from the couple's list, so a guest can't add people.
    const guests = household.guests.map((guest) => ({
      ...guest,
      ...data.answers.find(({ id }) => id === guest.id),
    }));
    await site.system.data.households.update(household.id, { guests, repliedAt: site.now() });
    return "saved";
  });
