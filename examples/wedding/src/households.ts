import { longDay, readHome, readSettings } from "./settings";
import { site } from "./site";
import { words } from "./words";

export const languageOf = { English: "en", Polish: "pl" } as const;

export async function readGuests(householdId: string) {
  const { items } = await site.data.guests.list({
    where: { householdId },
    orderBy: { age: "asc", name: "asc" },
    limit: 100,
  });
  return items;
}

/** Everybody who hasn't said yes or no to something that they are invited to, by household. */
export async function listSilent() {
  const [households, guests] = await Promise.all([
    Array.fromAsync(site.data.households.all({ orderBy: { name: "asc" } })),
    Array.fromAsync(site.data.guests.all({ orderBy: { name: "asc" } })),
  ]);
  const byHousehold = Map.groupBy(guests, ({ householdId }) => householdId);
  return households
    .map((household) => ({
      household,
      names: (byHousehold.get(household.id) ?? [])
        .filter((guest) => household.invitedTo.some((part) => guest[part] === null))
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
  const household = await site.data.households.get(householdId, { withPrivate: true });
  if (!household?.email) return;
  const language = languageOf[household.language];
  const [{ invitation }, { replyUntil }] = await Promise.all([readHome(language), readSettings()]);
  const { dear, email } = words[language];
  const day = longDay(replyUntil, language);
  await site.email.send({
    to: household.email,
    subject: kind === "invitation" ? email.subject : email.reminderSubject,
    text: [
      `${dear(household.name)},`,
      kind === "invitation" ? invitation : email.reminder(day),
      email.link(household.link.url, day),
      email.love,
    ].join("\n\n"),
    once,
  });
  if (kind === "invitation")
    await site.data.households.update(household.id, { invitedAt: site.now() });
}
