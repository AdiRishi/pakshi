import { labelOf, type FieldDefinition, type Fields } from "@repo/definition";
import { Button } from "@repo/ui";

import { useDescribe, type Titles } from "../fields/describe.ts";
import { readObject, type Values } from "../fields/values.ts";
import { words as ofFields } from "../fields/words.ts";
import { useWords } from "../i18n/words.ts";
import { isSame } from "../saving/merge.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { ChangeOf, Inside } from "./change-of.tsx";
import { partsOf, shared, type Opened } from "./draft.ts";
import { words } from "./editor-words.ts";
import { fieldAt, namesIn, seenAt, wordsAt } from "./parted.ts";

/** What `before` says in another way than `now`. */
export const changedKeys = (fields: Fields, before: Values, now: Values) =>
  Object.keys(before).filter(
    (key) => !isSame(seenAt(fields, before, key, now), seenAt(fields, now, key, now)),
  );

/** What staff write of a slug. The page above gives the rest, as in "about/team". */
export const ownPart = (field: FieldDefinition | undefined, slug: string) =>
  field?.kind === "slug" && field.under !== undefined
    ? slug.slice(slug.lastIndexOf("/") + 1)
    : slug;

/**
 * The same values with the web address that an entry has. A draft only has one that somebody wrote,
 * and the others are made from the title when it goes online.
 */
export const withAddresses = (
  fields: Fields,
  values: Values,
  addresses: Opened["addresses"],
): Values =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      const { language, name } = partsOf(key);
      if (value !== null || fields[name]?.kind !== "slug") return [key, value];
      const own = addresses.find(
        (one) => one.isCurrent && one.field === name && (one.language ?? language) === language,
      );
      return [key, own ? ownPart(fields[name], own.slug) : null];
    }),
  );

/** Gives a function that names a part of an entry, such as "Title (French)". */
export function useKeyName(fields: Fields) {
  const text = useWords(words);
  const { address } = useWords(ofFields);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  return (key: string) => {
    const { language, name } = partsOf(key);
    const field = fields[name];
    const what =
      field?.kind === "slug"
        ? (field.label ?? address)
        : field
          ? labelOf(name, field)
          : text.sharing;
    return language === shared || languages.length === 1
      ? what
      : `${what} (${languageName(language)})`;
  };
}

/** What search engines and shared links get, as fields. */
export function useSharingFields(): Fields {
  const text = useWords(words);
  return {
    title: { kind: "text", label: text.title },
    description: { kind: "text", label: text.description },
    image: { kind: "image", label: text.picture },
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
  /** What stands above the newer text, if that isn't how it is now. */
  nowName?: string | undefined;
  /** Without it, somebody only looks. */
  onPutBack?: ((key: string) => Promise<void>) | undefined;
}

/** What somebody changed, each with the text from before and a way back to it. */
export function Differences({
  fields,
  before,
  now,
  titles,
  beforeName,
  nowName,
  onPutBack,
}: DifferencesProps) {
  const text = useWords(words);
  const nameOfKey = useKeyName(fields);
  const sharing = useSharingFields();
  const describe = useDescribe();
  const { languages } = useSite();
  const names = new Map([
    ...namesIn(fields, before, languages, describe, titles),
    ...namesIn(fields, now, languages, describe, titles),
  ]);
  return (
    <ul className="divide-border border-border grid divide-y border-y">
      {changedKeys(fields, before, now).map((key) => {
        const field = fieldAt(fields, key);
        return (
          <li key={key} className="grid gap-2 py-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold">{nameOfKey(key)}</h3>
              {onPutBack && !(field && isFixed(field)) && (
                <Button
                  label={text.putBack}
                  about={nameOfKey(key)}
                  onAction={() => onPutBack(key)}
                />
              )}
            </div>
            {field ? (
              <ChangeOf
                field={field}
                before={seenAt(fields, before, key, now)}
                now={seenAt(fields, now, key, now)}
                names={names}
                isOnlyWords={wordsAt(fields, key) !== undefined}
                titles={titles}
                beforeName={beforeName}
                nowName={nowName}
              />
            ) : (
              <Inside
                fields={sharing}
                before={readObject(before[key]) ?? {}}
                now={readObject(now[key]) ?? {}}
                titles={titles}
                beforeName={beforeName}
                nowName={nowName}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
