import type { Fields } from "@repo/definition";
import {
  ChecksField,
  DateField,
  FormDialog,
  RadioField,
  toast,
  useForm,
  useFormat,
  useUi,
  type NeedsPerson,
} from "@repo/ui";
import { useState } from "react";

import { useExplain } from "../errors.ts";
import { nameOf } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";
import { addDays } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { datesFrom, daysBetween, movedBy, startsIn, weeksAfter } from "./repeat.ts";
import { words } from "./words.ts";

interface Repeating {
  start: string;
  until: string | null;
  without: readonly string[];
}

interface RepeatDialogProps {
  title: string;
  fields: Fields;
  values: Values;
  /** The date that moves unless somebody chooses another one. */
  first: string;
  needsPerson?: NeedsPerson | undefined;
  /** Makes the one of another day. The ID is the same if somebody tries again. */
  add: (move: (values: Values) => Values, id: string) => Promise<void>;
  onClose: () => void;
}

/** Copies something to the same day of the next weeks, without those that somebody leaves out. */
export function RepeatDialog({
  title,
  fields,
  values,
  first,
  needsPerson,
  add,
  onClose,
}: RepeatDialogProps) {
  const text = useWords(words);
  const { day: write } = useFormat();
  const { language } = useUi();
  const explain = useExplain();
  const clock = useClock();
  const datesOf = (start: string) => datesFrom(start, fields, values, clock);
  const [ids] = useState(() => new Map<string, string>());
  const [done, setDone] = useState<readonly string[]>([]);

  const form = useForm<Repeating>({
    saved: { start: first, until: null, without: [] },
    required: ["until"],
    check: ({ start, until, without }) => ({
      without:
        until !== null &&
        weeksAfter(datesOf(start).day, until).every((one) => without.includes(one))
          ? text.noDay
          : undefined,
    }),
    save: async ({ start, until, without }) => {
      const dates = datesOf(start);
      const { day } = dates;
      const keyOf = (one: string) => `${start} ${one}`;
      const wanted = weeksAfter(day, until ?? day).filter((one) => !without.includes(one));
      const added = [...done];
      const failed: string[] = [];
      for (const one of wanted.filter((next) => !done.includes(keyOf(next)))) {
        const id = ids.get(keyOf(one)) ?? crypto.randomUUID();
        ids.set(keyOf(one), id);
        try {
          await add((old) => movedBy(daysBetween(day, one), dates, old, clock), id);
          added.push(keyOf(one));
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
  const { start, until, without } = form.values;
  const { day, moving } = datesOf(start);
  const days =
    until === null ? [] : weeksAfter(day, until).filter((one) => !done.includes(`${start} ${one}`));
  const left = days.filter((one) => !without.includes(one));
  const label = (name: string) => (fields[name] ? nameOf(name, fields[name]) : name);
  const starts = startsIn(fields, values, clock);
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
      {starts.length > 1 && (
        <RadioField
          label={text.whichMoves}
          choices={starts.map((name) => ({ value: name, label: label(name) }))}
          value={start}
          onChange={(chosen) => {
            form.change("start", chosen ?? first);
            form.change("until", null);
            form.change("without", []);
          }}
        />
      )}
      {moving.length > 1 && (
        <p>{text.moves(new Intl.ListFormat(language).format(moving.map(label)))}</p>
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
