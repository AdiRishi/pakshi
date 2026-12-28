import { StaffRefusal } from "@repo/staff-client";
import { useForm, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { emailsQuery, refreshEmails, type OpenedEmail } from "./data.ts";
import { forEmail, sentencesNow, spotOf, type Spot } from "./sentences.ts";
import { words } from "./words.ts";

/**
 * What staff say in one email, in all of its languages at once. `showLanguage` runs before a mistake
 * is shown that stands in that language.
 */
export function useWording(
  { id, places, values, languages }: OpenedEmail,
  showLanguage: (language: string) => Promise<void>,
) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const saved: Readonly<Record<Spot, string>> = Object.fromEntries(
    languages.flatMap((one) => {
      const sentences = sentencesNow(one, values);
      return places.map((place) => [spotOf(one.language, place), sentences[place]] as const);
    }),
  );
  const show = async (spot: string | undefined) => {
    const [language] = spot?.split("/") ?? [];
    if (language !== undefined) await showLanguage(language);
  };

  const form = useForm<typeof saved>({
    saved,
    save: async (_, changes) => {
      const edited = languages.flatMap(({ language, texts: own, pakshis }) =>
        places.flatMap((place) => {
          const spot = spotOf(language, place);
          const sentence = changes[spot];
          if (sentence === undefined) return [];
          const required = place !== "note" || Boolean(pakshis.note?.trim());
          const to = forEmail(sentence, values);
          return [{ spot, language, place, required, from: own[place] ?? null, to }];
        }),
      );
      const missing = edited.filter(({ required, to }) => required && !to.trim());
      if (missing.length) {
        await show(missing[0]?.spot);
        return {
          mistakes: Object.fromEntries(missing.map(({ spot }) => [spot, texts.form.missing])),
        };
      }
      const byLanguage = Map.groupBy(edited, ({ language }) => language);
      try {
        await api.call("email.change", {
          id,
          texts: Object.fromEntries(
            [...byLanguage].map(([language, all]) => [
              language,
              Object.fromEntries(all.map(({ place, from, to }) => [place, { from, to }])),
            ]),
          ),
        });
      } catch (error) {
        if (!(error instanceof StaffRefusal)) throw error;
        if (error.code === "not_found") {
          await client.invalidateQueries({ queryKey: emailsQuery.queryKey });
          return { problem: text.unavailable };
        }
        if (!error.problems.length) throw error;
        const wrong = error.problems.map(
          ({ path, message }) => [path.split(".").slice(1).join("/"), message] as const,
        );
        await show(wrong[0]?.[0]);
        if (error.code !== "condition") return { mistakes: Object.fromEntries(wrong) };
        // Each of these fields then shows what the colleague saved.
        await refreshEmails(client);
        return { problem: text.clash };
      }
      await refreshEmails(client);
      return undefined;
    },
  });

  const changed = form.hasChanges
    ? languages
        .map(({ language }) => language)
        .filter((language) =>
          places.some((place) => {
            const spot = spotOf(language, place);
            return form.values[spot] !== saved[spot];
          }),
        )
    : [];
  return { form, changed };
}
