import { Failed, LinkList, Loading, Page, Section, useFormat } from "@repo/ui";
import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { useBackToSettings } from "./back.tsx";
import { translatedIn } from "./pages.ts";
import { words } from "./words.ts";

/** What visitors see in one language and not in another, with the way to each of them. */
export function useMissing(enabled = true) {
  const site = useSite();
  const places = site.languages.flatMap((language) =>
    translatedIn(site).map((collection) => ({ language, collection })),
  );
  const found = useQueries({
    queries: places.map(({ language, collection: { name } }) => ({
      ...ask("content.list", {
        collection: name,
        language,
        show: { missingIn: language },
        search: null,
        where: {},
        orderBy: [],
        limit: 1,
        cursor: null,
        total: true,
      }),
      enabled,
    })),
  });
  const isWhole = found.every(({ data }) => data);
  return {
    /** Nothing until all of them are there. */
    missing: isWhole
      ? places.flatMap((place, at) => {
          const count = found[at]?.data?.total ?? 0;
          return count > 0 ? [{ ...place, count }] : [];
        })
      : undefined,
    error: isWhole ? null : (found.find(({ error }) => error)?.error ?? null),
    retry: async () => {
      await Promise.all(found.map((query) => query.refetch()));
    },
  };
}

export function LanguagesPage() {
  const text = useWords(words);
  const { number } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const { missing, error, retry } = useMissing();
  const back = useBackToSettings();
  if (error)
    return (
      <Page title={text.pages.languages} back={back}>
        <Failed error={error} onRetry={retry} />
      </Page>
    );
  return (
    <Page title={text.pages.languages} back={back}>
      <div className="grid max-w-2xl gap-10">
        {languages.map((language, at) => {
          const name = languageName(language);
          const rows = missing?.filter((one) => one.language === language);
          return (
            <Section
              key={language}
              title={name}
              description={at === 0 ? text.firstLanguage : undefined}
            >
              {!rows ? (
                <Loading lines={2} />
              ) : rows.length ? (
                <LinkList
                  label={text.missingIn(name)}
                  rows={rows.map(({ collection, count }) => ({
                    id: collection.name,
                    label: collection.label,
                    detail: text.notThere(count, number(count)),
                    link: (
                      <Link
                        to="/content/$collection"
                        params={{ collection: collection.name }}
                        search={{ list: `missing ${language}` }}
                      />
                    ),
                  }))}
                />
              ) : (
                <p>{text.allThere}</p>
              )}
            </Section>
          );
        })}
        <p className="text-muted-foreground text-pretty">{text.languagesWhy}</p>
      </div>
    </Page>
  );
}
