import { longDay } from "./dates";
import { site } from "./site";
import { parts } from "./wedding";
import { words } from "./words";

export const languageOf = (name: string) => (name === "Polish" ? "pl" : "en");

export const invitedParts = (invitedTo: readonly string[]) =>
  parts.filter((part) => invitedTo.includes(part));

export async function readGuests(householdId: string) {
  return await site.system.data.guests.all({
    where: { householdId },
    orderBy: { createdAt: "asc" },
  });
}

/** Everybody who hasn't said yes or no to something that they are invited to, by household. */
export async function listSilent() {
  const [households, guests] = await Promise.all([
    site.system.data.households.all({ orderBy: { name: "asc" } }),
    site.system.data.guests.all({ orderBy: { name: "asc" } }),
  ]);
  const byHousehold = Map.groupBy(guests, ({ householdId }) => householdId);
  return households
    .map((household) => ({
      household,
      names: (byHousehold.get(household.id) ?? [])
        .filter((guest) => invitedParts(household.invitedTo).some((part) => guest[part] === null))
        .map(({ name }) => name),
    }))
    .filter(({ names }) => names.length > 0);
}

/** Sends a household its link. With `once`, it goes out a single time, however often this runs. */
export async function sendLink(
  kind: "invitation" | "reminder",
  householdId: string,
  once?: string,
) {
  const household = await site.system.data.households.get(
    { id: householdId },
    { withPrivate: true },
  );
  if (!household?.email) return;
  const language = languageOf(household.language);
  const [{ invitation }, { replyUntil }] = await Promise.all([
    site.system.data.home.get({ language }),
    site.system.data.details.get(),
  ]);
  const { dear, email } = words[language];
  const day = longDay(replyUntil, language);
  await site.system.email.send({
    to: household.email,
    subject: kind === "invitation" ? email.subject : email.reminderSubject,
    text: [
      `${dear(household.name)},`,
      kind === "invitation" ? invitation : email.reminder(day),
      email.link(household.link.url, day),
    ].join("\n\n"),
    once,
  });
  if (kind === "invitation")
    await site.system.data.households.update(household.id, { invitedAt: site.now() });
}
