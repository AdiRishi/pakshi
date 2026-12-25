import clsx from "clsx";
import { Languages as LanguagesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import type { Problem } from "../fields/editing.ts";
import { useSiteLanguageName, useSite } from "../shell/site.ts";
import type { Standing } from "./online.ts";

interface LanguagesProps {
  value: string;
  standingOf: (language: string) => Standing;
  problems: readonly Problem[];
  onChange: (language: string) => void;
  /** Another language to have in view, where somebody can write beside it. */
  compare?: {
    language: string | undefined;
    onChange: (language: string | undefined) => void;
  };
}

/** Chooses the language to write in. */
export function Languages({ value, standingOf, problems, onChange, compare }: LanguagesProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const nameOf = useSiteLanguageName();
  return (
    <div className="border-line mb-7 flex flex-wrap items-end justify-between gap-x-4 border-b">
      <fieldset aria-label={t("languages.write")} className="flex flex-wrap gap-x-5">
        {languages.map((language) => {
          const standing = standingOf(language);
          const isWrong = problems.some((problem) => problem.language === language);
          return (
            <button
              key={language}
              type="button"
              aria-pressed={language === value}
              onClick={() => onChange(language)}
              className="text-muted-foreground hover:text-ink aria-pressed:border-accent aria-pressed:text-ink -mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent aria-pressed:font-semibold"
            >
              <span
                aria-hidden
                className={clsx(
                  "size-2 rounded-full",
                  isWrong
                    ? "bg-danger"
                    : {
                        published: "bg-accent",
                        changed: "bg-beak",
                        draft: "ring-control ring-[1.5px] ring-inset",
                      }[standing],
                )}
              />
              {nameOf(language)}
              <span className="sr-only">
                {t(isWrong ? "languages.unfinished" : `content.state.${standing}`)}
              </span>
            </button>
          );
        })}
      </fieldset>
      {compare && (
        <Compare
          others={languages.filter((language) => language !== value)}
          compared={compare.language === value ? undefined : compare.language}
          onChange={compare.onChange}
        />
      )}
    </div>
  );
}

interface CompareProps {
  others: readonly string[];
  compared: string | undefined;
  onChange: (language: string | undefined) => void;
}

function Compare({ others, compared, onChange }: CompareProps) {
  const { t } = useTranslation();
  const nameOf = useSiteLanguageName();
  const [only] = others;
  const button = { variant: "quiet", icon: <LanguagesIcon aria-hidden /> } as const;
  if (compared !== undefined)
    return (
      <Button {...button} onClick={() => onChange(undefined)}>
        {t("languages.stop", { language: nameOf(compared) })}
      </Button>
    );
  if (others.length === 1 && only !== undefined)
    return (
      <Button {...button} onClick={() => onChange(only)}>
        {t("languages.see", { language: nameOf(only) })}
      </Button>
    );
  return (
    <Menu align="end" trigger={<Button {...button}>{t("languages.compare")}</Button>}>
      {others.map((language) => (
        <MenuItem key={language} onClick={() => onChange(language)}>
          {nameOf(language)}
        </MenuItem>
      ))}
    </Menu>
  );
}
