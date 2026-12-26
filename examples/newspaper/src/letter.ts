import { refused } from "pakshi";

import { formatWeekday } from "./dates";
import { type Language, words } from "./languages";
import { site } from "./site";
import { arrangeFront } from "./stories";

const confirmation = {
  fr: {
    subject: "Confirmez la lettre du matin",
    text: "Quelqu’un a demandé la lettre du matin de La Vigie pour cette adresse. Si c’est vous, ouvrez ce lien :",
    otherwise: "Sinon, ne faites rien. Nous n’écrirons plus.",
  },
  en: {
    subject: "Confirm the morning letter",
    text: "Somebody asked for the morning letter of La Vigie at this address. If it was you, open this link:",
    otherwise: "If not, do nothing. We won’t write again.",
  },
} as const;

export async function askForLetter(email: string, language: Language) {
  try {
    await site.rateLimit("letter", { times: 5, per: "hour" });
  } catch (error) {
    if (refused(error, "too_many")) return "attendre";
    throw error;
  }
  const known = await site.system.data.readers.get({ email });
  if (!known?.confirmed) {
    const { id } = await site.system.data.readers.upsert({ email }, { language });
    const reader = await site.system.data.readers.get({ id }, { withPrivate: true });
    const { subject, text, otherwise } = confirmation[language];
    if (reader)
      await site.system.email.send({
        to: email,
        subject,
        text: `${text}\n\n${reader.confirm.url}\n\n${otherwise}`,
        once: `confirm:${id}:${site.today()}`,
      });
  }
  // The same answer for an address that we know, so that nobody can find out who reads us.
  return "demandee";
}

export async function confirmLetter(token: string) {
  const reader = await site.system.data.readers.get({ confirm: token });
  if (!reader) return { language: "fr", state: "inconnue" } as const;
  await site.system.data.readers.update(reader.id, { confirmed: true });
  return { language: reader.language, state: "confirmee" } as const;
}

export async function stopLetter(token: string) {
  const reader = await site.system.data.readers.get({ stop: token });
  if (!reader) return { language: "fr", state: "inconnue" } as const;
  await site.system.data.readers.delete(reader.id);
  return { language: reader.language, state: "arretee" } as const;
}

async function writeLetter(language: Language) {
  const { main } = await arrangeFront(language);
  const { writtenIn } = words[language];
  const stories = main.map((story) => {
    const note = story.language === language ? "" : ` (${writtenIn[story.language]})`;
    const url = site.url(`/${language}/articles/${story.slug}`);
    return [`${story.title}${note}`, story.standfirst, url].filter(Boolean).join("\n");
  });
  return {
    subject: `La Vigie, ${formatWeekday(site.now(), language)}`,
    text: stories.join("\n\n"),
  };
}

export const writeLetters = async () => ({
  fr: await writeLetter("fr"),
  en: await writeLetter("en"),
});

/** Sends the letters of a day to fifty readers, and returns where the next fifty start. */
export async function sendSome(
  letters: Awaited<ReturnType<typeof writeLetters>>,
  day: string,
  cursor: string | null,
) {
  const { items, nextCursor } = await site.system.data.readers.list({
    where: { confirmed: true },
    withPrivate: true,
    limit: 50,
    cursor,
  });
  for (const { id, email, language, stop } of items) {
    const { subject, text } = letters[language];
    await site.system.email.send({
      to: email,
      subject,
      text: `${text}\n\n${words[language].letterStop} ${stop.url}`,
      unsubscribe: stop.url,
      once: `letter:${day}:${id}`,
    });
  }
  return nextCursor;
}
