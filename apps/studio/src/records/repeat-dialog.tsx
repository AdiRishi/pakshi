import type { Fields } from "@repo/definition";
import {
  ChecksField,
  DateField,
  FormDialog,
  toast,
  useForm,
  useFormat,
  useUi,
  type NeedsPerson,
} from "@repo/ui";
import { useState } from "react";

import { useExplain } from "../errors.ts";
import { nameOf } from "../fields/describe.ts";
import { addDays } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { weeksAfter, type Dates } from "./repeat.ts";
import { words } from "./words.ts";

interface RepeatDialogProps {
  title: string;
  /** Of the one that is there. */
  dates: Dates;
  fields: Fields;
  needsPerson?: NeedsPerson | undefined;
  /** Makes the one of this day. The ID is the same if somebody tries again. */
  add: (day: string, id: string) => Promise<void>;
  onClose: () => void;
}

/** Copies something to the same day of the next weeks, without those that somebody leaves out. */
export function RepeatDialog({
  title,
  dates: { day, moving, staying },
  fields,
  needsPerson,
  add,
  onClose,
}: RepeatDialogProps) {
  const text = useWords(words);
  const { day: write } = useFormat();
  const { language } = useUi();
  const explain = useExplain();
  const [ids] = useState(() => new Map<string, string>());
  const [done, setDone] = useState<readonly string[]>([]);

  const form = useForm<{ until: string | null; without: readonly string[] }>({
    saved: { until: null, without: [] },
    required: ["until"],
    check: ({ until, without }) => ({
      without:
        until !== null && weeksAfter(day, until).every((one) => without.includes(one))
          ? text.noDay
          : undefined,
    }),
    save: async ({ until, without }) => {
      const wanted = weeksAfter(day, until ?? day).filter((one) => !without.includes(one));
      const added = [...done];
      const failed: string[] = [];
      for (const one of wanted.filter((next) => !done.includes(next))) {
        const id = ids.get(one) ?? crypto.randomUUID();
        ids.set(one, id);
        try {
          await add(one, id);
          added.push(one);
        } catch (error) {
          // A full room on one day must not stop the others.
          failed.push(
            text.dayFailed(write(one), error instanceof Error ? explain(error) : String(error)),
          );
        }
      }
      setDone(added);
      if (added.length) toast.success(text.addedSome(added.length));
      if (failed.length) return { problem: failed.join(" ") };
      onClose();
      return undefined;
    },
  });
  const { until, without } = form.values;
  const days = until === null ? [] : weeksAfter(day, until).filter((one) => !done.includes(one));
  const left = days.filter((one) => !without.includes(one));
  const named = (names: readonly string[]) =>
    new Intl.ListFormat(language).format(
      names.flatMap((name) => (fields[name] ? [nameOf(name, fields[name])] : [])),
    );
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.repeatTitle(title)}
      description={text.repeatWhy}
      submit={text.addSome(left.length)}
      needsPerson={needsPerson}
    >
      {moving.length + staying.length > 1 && (
        <p>
          {text.moves(named(moving))}
          {staying.length > 0 && ` ${text.stays(named(staying))}`}
        </p>
      )}
      <DateField
        label={text.until}
        hint={text.untilHint}
        min={addDays(day, 7)}
        max={addDays(day, 364)}
        {...form.field("until")}
      />
      {days.length > 0 && (
        <div className="max-h-72 overflow-y-auto">
          <ChecksField
            label={text.onDays}
            hint={text.onDaysHint}
            error={form.field("without").error}
            choices={days.map((one) => ({ value: one, label: write(one) }))}
            value={left}
            onChange={(chosen) =>
              form.change(
                "without",
                days.filter((one) => !chosen.includes(one)),
              )
            }
          />
        </div>
      )}
    </FormDialog>
  );
}
