import { LinkList, Page } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { useBackToSettings } from "./back.tsx";
import { words } from "./words.ts";

/** The languages that the code of the site has. What lacks a translation is work, and not a setting. */
export function LanguagesPage() {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  return (
    <Page title={text.pages.languages} back={useBackToSettings()}>
      <div className="grid max-w-2xl gap-4">
        <LinkList
          label={text.pages.languages}
          rows={languages.map((language, at) => ({
            id: language,
            label: languageName(language),
            detail: at === 0 ? text.firstLanguage : text.otherLanguage,
            end: text.toTranslations,
            link: <Link to="/translations" search={{ language }} />,
          }))}
        />
        <p className="text-muted-foreground text-pretty">
          {text.whenMissing(languageName(languages[0]))}
        </p>
        <p className="text-muted-foreground text-pretty">{text.languagesWhy}</p>
      </div>
    </Page>
  );
}
