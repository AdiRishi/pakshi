import { Button } from "@repo/ui";
import { useTranslation } from "react-i18next";

import { languages, Language, setLanguage } from "../i18n/index.ts";

/** Offers the other languages, each in its own words. */
export function LanguageSwitch() {
  const { i18n } = useTranslation("start");
  return (
    <div className="-ms-3.5 flex gap-1">
      {Language.options
        .filter((language) => language !== i18n.language)
        .map((language) => (
          <span key={language} lang={language}>
            <Button
              variant="quiet"
              label={languages[language]}
              onAction={() => setLanguage(language)}
            />
          </span>
        ))}
    </div>
  );
}
