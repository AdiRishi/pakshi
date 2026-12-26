import type { Fields } from "@repo/definition";
import { Button, Disclosure, Loaded, SidePanel, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { changedKeys, Differences } from "./differences.tsx";
import { flatten, partsOf } from "./draft.ts";
import { words } from "./editor-words.ts";
import { versionQuery, versionsQuery } from "./use-online.ts";

interface VersionsProps {
  entry: { collection: string; id: string };
  fields: Fields;
  now: Values;
  /** Adds the web addresses to what somebody wrote. */
  complete: (values: Values) => Values;
  /** Otherwise they only look. */
  canChange: boolean;
  onPutBack: (values: Values) => void;
  /** Makes the whole draft what it was. */
  onRestore: (number: number) => Promise<void>;
  onClose: () => void;
}

/** Each time that it went online, and each draft that an earlier version replaced. */
export function Versions({ onClose, ...props }: VersionsProps) {
  const text = useWords(words);
  const { moment } = useFormat();
  const languageName = useSiteLanguageName();
  const { languages } = useSite();
  const [open, setOpen] = useState<number>();
  const query = useQuery({ ...versionsQuery(props.entry), staleTime: 0 });
  return (
    <SidePanel
      isOpen
      isWide
      onOpenChange={onClose}
      title={text.versions}
      description={text.versionsWhy}
    >
      <Loaded from={query}>
        {(versions) =>
          versions.length ? (
            <ul className="divide-border border-border divide-y border-y">
              {versions.map(({ number, at, by, isPublished, wasPlanned, languages: online }) => (
                <li key={number} className="py-1.5">
                  <Disclosure
                    title={(isPublished ? text.wentOnline : text.wasDraft)(moment(at))}
                    summary={[
                      wasPlanned
                        ? by === null
                          ? text.byItself
                          : text.plannedBy(by)
                        : (by ?? text.colleague),
                      ...(languages.length > 1 ? online.map(languageName) : []),
                    ].join(", ")}
                    isOpen={open === number}
                    onOpenChange={(isOpen) => setOpen(isOpen ? number : undefined)}
                  >
                    {open === number && <Version {...props} number={number} />}
                  </Disclosure>
                </li>
              ))}
            </ul>
          ) : (
            <p>{text.versionsNone}</p>
          )
        }
      </Loaded>
    </SidePanel>
  );
}

function Version({
  entry,
  fields,
  now,
  number,
  complete,
  canChange,
  onPutBack,
  onRestore,
}: Omit<VersionsProps, "onClose"> & { number: number }) {
  const text = useWords(words);
  const languageName = useSiteLanguageName();
  const query = useQuery(versionQuery(entry, number));
  return (
    <Loaded from={query}>
      {(version) => {
        const old = flatten(fields, version);
        const before = complete(old);
        const changed = changedKeys(before, now);
        const own = version.languages
          .map(({ language }) => language)
          .filter((language) => changed.some((key) => partsOf(key).language === language));
        const pick = (keys: readonly string[]) =>
          onPutBack(Object.fromEntries(keys.map((key) => [key, old[key] ?? null])));
        if (!changed.length) return <p className="py-3">{text.isTheSame}</p>;
        return (
          <div className="grid gap-3 py-3">
            {canChange && (
              <div className="flex flex-wrap gap-2">
                <Button variant="solid" label={text.bringBack} onAction={() => onRestore(number)} />
                {version.languages.length > 1 &&
                  own.map((language) => (
                    <Button
                      key={language}
                      label={text.bringBackOne(languageName(language))}
                      onAction={() =>
                        pick(changed.filter((key) => partsOf(key).language === language))
                      }
                    />
                  ))}
              </div>
            )}
            <Differences
              fields={fields}
              before={before}
              now={now}
              titles={version.titles}
              beforeName={text.before}
              canPutBack={canChange}
              onPutBack={(key) => pick([key])}
            />
          </div>
        );
      }}
    </Loaded>
  );
}
