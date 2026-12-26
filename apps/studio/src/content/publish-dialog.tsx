import { dayOf } from "@repo/definition/values";
import { ChecksField, FormDialog, MomentField, useForm, useFormat } from "@repo/ui";

import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { words } from "./editor-words.ts";
import type { Standing } from "./online.ts";
import type { Step } from "./use-publish.ts";

interface PublishDialogProps {
  kind: "publish" | "schedule";
  title: string;
  state: EntryState | null;
  /** Ticked before somebody chooses. */
  languages: readonly string[];
  /** Whether a question about languages makes sense. */
  asksLanguages: boolean;
  standingOf: (language: string) => Standing;
  /** The names of what visitors don't see yet, for an entry that is online. */
  changed: readonly string[];
  /** Says whether it worked. If not, the page shows what is in the way. */
  onStep: (step: Step) => Promise<boolean>;
  onClose: (isDone: boolean) => void;
}

/** Asks once before something goes online: which languages, and when. */
export function PublishDialog({
  kind,
  title,
  state,
  languages,
  asksLanguages,
  standingOf,
  changed,
  onStep,
  onClose,
}: PublishDialogProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { languages: all } = useSite();
  const languageName = useSiteLanguageName();
  const clock = useClock();
  const now = useNow();
  const isLater = kind === "schedule";
  const planned = state?.scheduled;
  const timeOf = (when: string | null) => (when === null ? undefined : fromLocalInput(when, clock));
  const form = useForm<{ languages: readonly string[]; when: string | null }>({
    saved: {
      languages: isLater && planned ? planned.languages : languages,
      when: planned
        ? toLocalInput(planned.at, clock)
        : `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
    },
    required: ["languages", ...(isLater ? (["when"] as const) : [])],
    check: ({ when }) => ({
      when: isLater && (timeOf(when) ?? Infinity) <= Date.now() ? text.whenPast : undefined,
    }),
    save: async ({ languages: chosen, when }) => {
      const at = timeOf(when);
      const step: Step =
        isLater && at !== undefined
          ? { kind: "schedule", languages: chosen, at }
          : { kind: "publish", languages: chosen };
      onClose(await onStep(step));
    },
  });
  const at = timeOf(form.values.when);
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose(false);
      }}
      form={form}
      title={(isLater ? text.laterTitle : text.publishTitle)(title)}
      submit={isLater && at !== undefined ? text.publishAt(momentInside(at)) : text.publish}
      needsPerson={{ kind: "publish", consequence: isLater ? text.laterWhy : text.publishWhy }}
    >
      {changed.length > 0 && (
        <div>
          <p>{text.changedTitle}</p>
          <ul className="text-muted-foreground list-disc ps-5">
            {changed.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      )}
      {isLater && <MomentField label={text.when} {...form.field("when")} />}
      {asksLanguages && (
        <ChecksField
          label={text.languages}
          choices={all.map((language) => ({
            value: language,
            label: text.standing[standingOf(language)](languageName(language)),
          }))}
          {...form.field("languages")}
        />
      )}
    </FormDialog>
  );
}
