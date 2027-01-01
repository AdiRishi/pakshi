import { notFound } from "@tanstack/react-router";
import { currentOption, refused } from "pakshi";

import { longDay } from "./dates";
import { invitedParts, languageOf, readGuests } from "./households";
import { readPlan } from "./plan";
import { site } from "./site";
import { ages, type mains, type Language, type Part } from "./wedding";
import type { problems } from "./words";

export async function findHousehold(token: string) {
  const household = await site.data.households.get({ link: token });
  if (!household) throw notFound();
  return household;
}

const dinnerFor = (age: (typeof ages)[number], main: Reply["main"]) =>
  ({ Adult: main, Child: "Children's dinner", Baby: "No dinner (baby)" } as const)[age];

export async function readInvitation(token: string, chosen: Language | null = null) {
  const household = await findHousehold(token);
  const { name, invitedTo, song } = household;
  const language = chosen ?? languageOf(household.language);
  const parts = invitedParts(invitedTo);
  const [guests, settings, plan, busSeatsLeft] = await Promise.all([
    readGuests(household.id),
    site.data.details.get(),
    readPlan(language, parts),
    site.data.guests.left("bus"),
  ]);
  const today = site.today();
  return {
    version: household.version,
    language,
    name,
    song,
    parts,
    guests: guests.map((guest) => ({
      id: guest.id,
      version: guest.version,
      name: guest.name,
      age: guest.age,
      mehndi: guest.mehndi,
      wedding: guest.wedding,
      walk: guest.walk,
      dinner: guest.dinner,
      allergies: guest.allergies,
      bus: guest.bus,
    })),
    busSeatsLeft,
    meeraPhone: settings.meeraPhone,
    mayAnswer: today <= settings.replyUntil,
    replyUntil: longDay(settings.replyUntil, language),
    mayAddPhotos: today >= settings.photosFrom,
    ...plan,
  };
}

export type Invitation = Awaited<ReturnType<typeof readInvitation>>;

interface Reply {
  guestId: string;
  version: string;
  mehndi: "Yes" | "No" | null;
  wedding: "Yes" | "No" | null;
  walk: "Yes" | "No" | null;
  main: (typeof mains)[number] | null;
  allergies: string | null;
  bus: boolean;
}

/** Saves the answers of the whole household, or none of them and says why. */
export async function saveAnswers({
  token,
  version,
  song,
  guests: given,
}: {
  token: string;
  version: string;
  song: string | null;
  guests: readonly Reply[];
}): Promise<keyof typeof problems | null> {
  const household = await findHousehold(token);
  const [{ replyUntil }, guests] = await Promise.all([
    site.data.details.get(),
    readGuests(household.id),
  ]);
  if (site.today() > replyUntil) return "closed";
  if (given.length !== guests.length) return "condition";

  const invitedTo = invitedParts(household.invitedTo);
  const replies = guests.flatMap(({ id, age, tableId }) => {
    const reply = given.find(({ guestId }) => guestId === id);
    if (!reply || invitedTo.some((part) => !reply[part])) return [];
    const said = (part: Part) => (invitedTo.includes(part) ? reply[part] : null);
    const comes = said("wedding") === "Yes";
    const group = currentOption(ages, age);
    const dinner = comes && group ? dinnerFor(group, reply.main) : null;
    if (comes && !dinner) return [];
    const changes = {
      mehndi: said("mehndi"),
      wedding: said("wedding"),
      walk: said("walk"),
      dinner,
      bus: comes && reply.bus,
      tableId: comes ? tableId : null,
      allergies: reply.allergies,
    };
    return [{ guest: { id, version: reply.version }, changes }];
  });
  if (replies.length < guests.length) return "incomplete";

  try {
    await site.system.batch((data) => {
      data.households.update({ id: household.id, version }, { song });
      for (const { guest, changes } of replies) data.guests.update(guest, changes);
    });
    return null;
  } catch (error) {
    if (!refused(error, "full")) throw error;
    return error.rule === "bus" ? "bus_full" : "barn_full";
  }
}
