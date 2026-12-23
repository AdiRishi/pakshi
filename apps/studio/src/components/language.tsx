import { useTranslation } from "react-i18next";

import { languages, Language, setLanguage } from "../i18n/index.ts";

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <fieldset aria-label={t("common.language")} className="-ml-2.5 flex gap-1">
      {Language.options.map((language) => (
        <button
          key={language}
          type="button"
          lang={language}
          aria-pressed={i18n.language === language}
          onClick={() => {
            setLanguage(language).catch(reportError);
          }}
          className="text-muted hover:text-ink aria-pressed:text-ink h-10 rounded-lg px-2.5 aria-pressed:font-medium lg:h-8"
        >
          {languages[language]}
        </button>
      ))}
    </fieldset>
  );
}
