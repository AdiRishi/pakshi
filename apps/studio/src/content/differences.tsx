import type { FieldDefinition, Fields } from "@repo/definition";
import { Button } from "@repo/ui";

import { nameOf, type Titles } from "../fields/describe.ts";
import { Show } from "../fields/show.tsx";
import { readObject, readText, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { isSame } from "../saving/merge.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { partsOf, shared } from "./draft.ts";
import { words } from "./editor-words.ts";

/** What `before` says in another way than `now`. */
export const changedKeys = (before: Values, now: Values) =>
  Object.keys(before).filter((key) => !isSame(before[key], now[key]));

/** Gives a function that names a part of an entry, such as "Title (French)". */
export function useKeyName(fields: Fields) {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  return (key: string) => {
    const { language, name } = partsOf(key);
    const what = fields[name] ? nameOf(name, fields[name]) : text.sharing;
    return language === shared || languages.length === 1
      ? what
      : `${what} (${languageName(language)})`;
  };
}

/** The site reads both of these, and only shows them. */
const isFixed = ({ kind }: FieldDefinition) => kind === "transcript" || kind === "privateLink";

interface DifferencesProps {
  fields: Fields;
  before: Values;
  now: Values;
  titles: Titles;
  /** What stands above the older text, such as "Online". */
  beforeName: string;
  canPutBack: boolean;
  onPutBack: (key: string) => void;
}

/** What somebody changed, each with the text from before and a way back to it. */
export function Differences({
  fields,
  before,
  now,
  titles,
  beforeName,
  canPutBack,
  onPutBack,
}: DifferencesProps) {
  const text = useWords(words);
  const nameOfKey = useKeyName(fields);
  return (
    <ul className="divide-border border-border grid divide-y border-y">
      {changedKeys(before, now).map((key) => {
        const field = fields[partsOf(key).name];
        const sides = [
          [beforeName, before[key]],
          [text.now, now[key]],
        ] as const;
        return (
          <li key={key} className="grid gap-2 py-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold">{nameOfKey(key)}</h3>
              {canPutBack && !(field && isFixed(field)) && (
                <Button
                  label={text.putBack}
                  about={nameOfKey(key)}
                  onAction={() => onPutBack(key)}
                />
              )}
            </div>
            <dl className="grid gap-3 sm:grid-cols-2">
              {sides.map(([side, value]) => (
                <div key={side} className="min-w-0">
                  <dt className="text-muted-foreground text-xs">{side}</dt>
                  <dd className="max-h-60 min-w-0 overflow-y-auto wrap-anywhere">
                    {field ? <Show field={field} value={value} titles={titles} /> : seoText(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

function seoText(value: Values[string] | undefined) {
  const { title, description } = readObject(value) ?? {};
  return [readText(title), readText(description)].filter(Boolean).join(". ");
}
