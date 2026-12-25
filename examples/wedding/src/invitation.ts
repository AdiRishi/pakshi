import { notFound } from "@tanstack/react-router";
import { refused } from "pakshi";

import type { Answers } from "./answers";
import { languageOf, readGuests } from "./households";
import { readPlan } from "./plan";
import { longDay, readSettings } from "./settings";
import { site } from "./site";
import { type ages, parts, seatsOnBus, type Language, type Part } from "./wedding";

export async function findHousehold(token: string) {
  const household = await site.data.households.get({ link: token });
  if (!household) throw notFound();
  return household;
}

const countBusSeatsLeft = async () =>
  seatsOnBus - (await site.data.guests.count({ where: { bus: true } }));

const dinnerFor = (age: (typeof ages)[number], main: Answers["guests"][number]["main"]) =>
  ({ Adult: main ?? null, Child: "Children's dinner", Baby: "No dinner (baby)" } as const)[age];

export async function readInvitation(token: string, chosen?: Language) {
  const household = await findHousehold(token);
  const { name, invitedTo, song } = household;
  const language = chosen ?? languageOf[household.language];
  const [guests, settings, plan, busSeatsLeft] = await Promise.all([
    readGuests(household.id),
    readSettings(),
    readPlan(language, invitedTo),
    countBusSeatsLeft(),
  ]);
  return {
    language,
    name,
    song,
    parts: parts.filter((part) => invitedTo.includes(part)),
    guests: guests.map((guest) => ({
      id: guest.id,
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
    mayAnswer: site.today() <= settings.replyUntil,
    replyUntil: longDay(settings.replyUntil, language),
    mayAddPhotos: site.today() >= settings.photosFrom,
    ...plan,
  };
}

export type Invitation = Awaited<ReturnType<typeof readInvitation>>;

/** Saves the answers of the whole household, or none of them. */
export async function saveAnswers(token: string, { song, guests: given }: Answers) {
  const household = await findHousehold(token);
  const [{ replyUntil }, guests] = await Promise.all([readSettings(), readGuests(household.id)]);
  if (site.today() > replyUntil) return "closed";

  const { invitedTo } = household;
  const replies = guests.flatMap(({ id, age, tableId }) => {
    const reply = given.find((one) => one.id === id);
    if (!reply || invitedTo.some((part) => !reply[part])) return [];
    const said = (part: Part) => (invitedTo.includes(part) ? (reply[part] ?? null) : null);
    const comes = said("wedding") === "Yes";
    const dinner = comes ? dinnerFor(age, reply.main) : null;
    if (comes && !dinner) return [];
    const changes = {
      mehndi: said("mehndi"),
      wedding: said("wedding"),
      walk: said("walk"),
      dinner,
      bus: comes && reply.bus,
      tableId: comes ? tableId : null,
      allergies: reply.allergies || null,
    };
    return [{ id, changes }];
  });
  if (replies.length < guests.length) return "incomplete";

  try {
    await site.batch((data) => {
      data.households.update(household.id, { song: song || null });
      for (const { id, changes } of replies) data.guests.update(id, changes);
    });
    return "saved";
  } catch (error) {
    if (!refused(error, "full")) throw error;
    // The refusal doesn't say whether the bus or the barn is full.
    const wanted = replies.filter(({ changes }) => changes.bus).length;
    const had = guests.filter(({ bus }) => bus).length;
    return wanted - had > (await countBusSeatsLeft()) ? "busFull" : "barnFull";
  }
}
