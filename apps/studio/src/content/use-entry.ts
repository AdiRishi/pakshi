import { useDescribe } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";
import { isSame } from "../saving/merge.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { changedKeys, useKeyName, withAddresses } from "./differences.tsx";
import { partsOf, readIn, shared, type Opened } from "./draft.ts";
import { valuesIn } from "./entry-fields.tsx";
import { standingOf } from "./online.ts";
import { useDraft } from "./use-draft.ts";
import { useEditorWords } from "./use-list-words.ts";
import { useOnline, usePlanned } from "./use-online.ts";
import { useSteps } from "./use-publish.ts";

interface EntryOptions {
  readonly collection: Collection;
  readonly id: string;
  readonly opened: Opened | undefined;
  readonly isNew: boolean;
  /** The language of its title. */
  readonly language: string;
}

/** An open entry: its draft with what somebody writes, beside what visitors see of it. */
export function useEntry({ collection, id, opened, isNew, language }: EntryOptions) {
  const text = useEditorWords(collection.name);
  const describe = useDescribe();
  const { name, fields, label, made, title: named } = collection;
  const { languages } = useSite();
  const entry = { collection: name, id };
  const editing = useDraft({ collection, id, opened, isNew });
  const { draft, saved, edits, state } = editing;
  const runStep = useSteps(draft, entry);
  const now: Values = { ...saved, ...edits };
  const values = valuesIn(fields, now, language);
  const titles = opened?.titles ?? [];
  const titleField = named === null ? undefined : fields[named];
  // One that nobody has translated yet still has a name to whoever translates it.
  const ownTitle =
    named !== null &&
    titleField &&
    [language, ...languages]
      .map((one) => describe(titleField, readIn(fields, now, named, one), titles))
      .find(Boolean);
  const online = useOnline(entry, fields, state);
  const complete = (all: Values) => withAddresses(fields, all, opened?.addresses ?? []);
  const nowSeen = complete(now);
  const nameOfKey = useKeyName(fields);
  const changed = online ? changedKeys(fields, complete(online.values), nowSeen) : [];
  const planned = usePlanned(entry, fields, state);
  /** What all languages share, and says something else in the plan. It goes online in each of them. */
  const sharedInPlan = (than: Values) =>
    planned
      ? changedKeys(fields, complete(planned.values), than)
          .filter((key) => partsOf(key).language === shared)
          .map(nameOfKey)
      : [];
  return {
    ...editing,
    entry,
    runStep,
    now,
    values,
    titles,
    title: made === "single" ? label : ownTitle || (state ? text.untitled : text.newIn(label)),
    online,
    planned,
    /** What the plan changes in every language that is online. */
    planShares: online ? sharedInPlan(complete(online.values)) : [],
    /** What it takes back there, if the draft goes online before it. */
    planUndoes: sharedInPlan(nowSeen),
    /** Adds the web addresses to what somebody wrote. */
    complete,
    nowSeen,
    /** What visitors don't see yet, for an entry that is online. */
    changed: changed.map((key) => ({ language: partsOf(key).language, name: nameOfKey(key) })),
    standing: (one: string) =>
      standingOf(one, state, () =>
        Object.entries(edits).some(
          ([key, value]) => partsOf(key).language === one && !isSame(value, saved[key]),
        ),
      ),
  };
}
export type OpenEntry = ReturnType<typeof useEntry>;
