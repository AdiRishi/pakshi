import type { StaffRefusal } from "@repo/staff-client";
import clsx from "clsx";
import { Languages as LanguagesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { useLanguageName } from "../i18n/index.ts";
import { useSite } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";

interface LanguagesProps {
  value: string;
  compared: string | undefined;
  state: EntryState | null;
  problems: StaffRefusal["problems"];
  onChange: (language: string) => void;
  onCompare: (language: string | undefined) => void;
}

/** Chooses the language to write in, and another one to have in view. */
export function Languages({
  value,
  compared,
  state,
  problems,
  onChange,
  onCompare,
}: LanguagesProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const nameOf = useLanguageName();
  const others = languages.filter((language) => language !== value);
  const [only] = others;
  const isComparing = compared !== undefined && compared !== value;
  const button = (
    <Button variant="quiet" icon={<LanguagesIcon aria-hidden />}>
      {t("languages.compare")}
    </Button>
  );
  return (
    <div className="border-line mb-7 flex flex-wrap items-end justify-between gap-x-4 border-b">
      <fieldset aria-label={t("languages.write")} className="flex flex-wrap gap-x-5">
        {languages.map((language) => {
          const isOnline = state?.published.some((one) => one.language === language) ?? false;
          const isWrong = problems.some((problem) => problem.language === language);
          return (
            <button
              key={language}
              type="button"
              aria-pressed={language === value}
              onClick={() => onChange(language)}
              className="text-muted hover:text-ink aria-pressed:border-accent aria-pressed:text-ink -mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent aria-pressed:font-semibold"
            >
              <span
                aria-hidden
                className={clsx(
                  "size-2 rounded-full",
                  isWrong
                    ? "bg-danger"
                    : isOnline
                      ? "bg-accent"
                      : "ring-control ring-[1.5px] ring-inset",
                )}
              />
              {nameOf(language)}
              <span className="sr-only">
                {t(
                  isWrong
                    ? "languages.unfinished"
                    : isOnline
                      ? "content.state.published"
                      : "content.state.draft",
                )}
              </span>
            </button>
          );
        })}
      </fieldset>
      {isComparing ? (
        <Button
          variant="quiet"
          icon={<LanguagesIcon aria-hidden />}
          onClick={() => onCompare(undefined)}
        >
          {t("languages.stop", { language: nameOf(compared) })}
        </Button>
      ) : others.length === 1 && only !== undefined ? (
        <Button
          variant="quiet"
          icon={<LanguagesIcon aria-hidden />}
          onClick={() => onCompare(only)}
        >
          {t("languages.see", { language: nameOf(only) })}
        </Button>
      ) : (
        <Menu align="end" trigger={button}>
          {others.map((language) => (
            <MenuItem key={language} onClick={() => onCompare(language)}>
              {nameOf(language)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}
