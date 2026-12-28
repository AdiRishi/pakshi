import { ActionMenu, Button } from "@repo/ui";
import clsx from "clsx";
import { Languages as LanguagesIcon } from "lucide-react";

import type { Problem } from "../fields/editing.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { words } from "./editor-words.ts";
import type { Standing } from "./online.ts";

interface LanguagesProps {
  value: string;
  standingOf: (language: string) => Standing;
  problems: readonly Problem[];
  onChange: (language: string) => void;
  /** Another language to have in view, below each field. */
  other: {
    readonly language: string | undefined;
    readonly onChange: (language: string | undefined) => void;
  };
}

/** Chooses the language to write in, and one to see below it. */
export function Languages({ value, standingOf, problems, onChange, other }: LanguagesProps) {
  const text = useWords(words);
  const { languages } = useSite();
  const nameOf = useSiteLanguageName();
  const others = languages.filter((language) => language !== value);
  const [only] = others;
  const shown = other.language === value ? undefined : other.language;
  return (
    <div className="flex flex-wrap items-center gap-x-4 @max-2xl:[&_button>span:not([class])]:sr-only">
      <fieldset aria-label={text.writeIn} className="flex flex-wrap gap-x-5">
        {languages.map((language) => {
          const standing = standingOf(language);
          // What has no language of its own is missing in each.
          const isWrong = problems.some((problem) => (problem.language ?? language) === language);
          return (
            <button
              key={language}
              type="button"
              aria-pressed={language === value}
              onClick={() => onChange(language)}
              className="text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground inline-flex items-center gap-2 border-b-2 border-transparent py-1.5 font-medium pointer-coarse:py-2.5"
            >
              <span
                aria-hidden
                className={clsx(
                  "size-2 rounded-full",
                  isWrong
                    ? "bg-destructive"
                    : {
                        published: "bg-success",
                        changed: "bg-warning",
                        draft: "border-control border",
                      }[standing],
                )}
              />
              {nameOf(language)}
              <span className="sr-only">
                {isWrong ? text.missing : text.standing[standing](nameOf(language))}
              </span>
            </button>
          );
        })}
      </fieldset>
      {shown !== undefined ? (
        <Button
          variant="quiet"
          icon={<LanguagesIcon aria-hidden />}
          label={text.hide(nameOf(shown))}
          onAction={() => other.onChange(undefined)}
        />
      ) : others.length === 1 && only !== undefined ? (
        <Button
          variant="quiet"
          icon={<LanguagesIcon aria-hidden />}
          label={text.show(nameOf(only))}
          onAction={() => other.onChange(only)}
        />
      ) : (
        <ActionMenu
          variant="quiet"
          label={text.showOther}
          groups={[
            others.map((language) => ({
              label: nameOf(language),
              onAction: () => other.onChange(language),
            })),
          ]}
        >
          <LanguagesIcon aria-hidden />
          <span>{text.showOther}</span>
        </ActionMenu>
      )}
    </div>
  );
}
