import type { Fields } from "@repo/definition";

import { readText, readTexts, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { useSite, type Site } from "../shell/site.ts";
import { useTitles } from "./data.ts";
import { words } from "./words.ts";

export type Accounts = NonNullable<Site["accounts"]>;

/** What Pakshi keeps about everybody. `language` has a control of its own, which names it. */
export function useAbout(hasEmail = true): Fields {
  const text = useWords(words);
  const required = useSite().accounts?.required ?? [];
  return {
    name: {
      kind: "text",
      label: text.name,
      optional: !required.includes("name"),
      maxLength: 200,
    },
    ...(hasEmail && {
      email: { kind: "text", format: "email", label: text.email, optional: true },
    }),
    phone: {
      kind: "text",
      format: "phone",
      label: text.phone,
      optional: !required.includes("phone"),
    },
  };
}

export const languageField = {
  language: { kind: "text", optional: true },
} as const satisfies Fields;

/**
 * The site's own fields. `visitor` is about the person, so staff can change those too. Only
 * `changeNeeds` keeps one from somebody on the staff.
 */
export function useOwnFields({ fields }: Accounts): Fields {
  const can = useCan();
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      const needed = "changeNeeds" in field ? field.changeNeeds : undefined;
      const mayChange = needed === undefined || can(needed);
      return [name, { ...field, staff: mayChange ? "edit" : "read" }];
    }),
  );
}

/** What the entries are called that some people's fields point at. */
export function useTitlesIn({ fields }: Accounts, all: readonly Values[]) {
  return useTitles(
    Object.entries(fields).flatMap(([name, field]) =>
      field.kind === "reference"
        ? [
            ...new Set(
              all.flatMap((values) =>
                field.many ? readTexts(values[name]) : (readText(values[name]) ?? []),
              ),
            ),
          ].map((id) => ({ collection: field.to, id }))
        : [],
    ),
  );
}

/** Whether somebody can choose among several, because a site with one language has no question. */
export const useHasLanguages = () => useSite().languages.length > 1;
