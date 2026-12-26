import { dayOf } from "@repo/definition/values";
import { wireDate } from "@repo/definition/wire";
import {
  DateField,
  FormDialog,
  PickField,
  RadioField,
  SelectField,
  useForm,
  type Day,
  type Found,
} from "@repo/ui";

import type { Question } from "../api.ts";
import { addDays, fromLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { searchEntries } from "../lists/filters.ts";
import { useClock, useSite } from "../shell/site.ts";
import { everything } from "./data.ts";
import type { Accounts } from "./fields.ts";
import { words } from "./words.ts";

type Given = Question<"access.give">;

/** The parts of the website that this person can give access to. */
export const useParts = () => (useSite().accounts?.opens ?? []).filter(({ canGive }) => canGive);

interface AccessDialogProps {
  parts: Accounts["opens"];
  does: "give" | "end";
  title: string;
  /** What happens, whether they choose one thing or a whole part. */
  why: (scope: "one" | "all" | null) => string;
  send: (opens: Given["opens"], until: Given["until"]) => Promise<void>;
  onClose: () => void;
}

/** Asks what to open for somebody as a present, or what to close: one thing or a whole part. */
export function AccessDialog({ parts, does, title, why, send, onClose }: AccessDialogProps) {
  const text = useWords(words);
  const clock = useClock();
  const gives = does === "give";
  const form = useForm<{
    part: string | null;
    scope: "one" | "all" | null;
    entry: Found | null;
    lastDay: Day | null;
  }>({
    saved: { part: parts[0]?.collection ?? null, scope: "one", entry: null, lastDay: null },
    required: ["part", "scope"],
    check: ({ scope, entry }) => ({
      entry: scope === "one" && !entry ? text.choose : undefined,
    }),
    save: async ({ part, scope, entry, lastDay }) => {
      const opens = scope === "all" ? everything : entry?.value;
      if (part === null || opens === undefined) return;
      // It ends with the last day, by the clock of the site.
      const ends = lastDay && fromLocalInput(`${addDays(lastDay, 1)}T00:00`, clock);
      await send({ [part]: opens }, ends ? wireDate(new Date(ends)) : null);
      onClose();
    },
  });
  const { part, scope } = form.values;
  const label = parts.find(({ collection }) => collection === part)?.label ?? "";
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={title}
      submit={gives ? text.giveConfirm : text.end}
      needsPerson={{ kind: "allow", consequence: why(scope) }}
    >
      {parts.length > 1 && (
        <SelectField
          label={text.part}
          choices={parts.map((one) => ({ value: one.collection, label: one.label }))}
          {...form.field("part")}
          onChange={(next) => {
            form.change("part", next);
            form.change("entry", null);
          }}
        />
      )}
      <RadioField
        label={gives ? text.what : text.whatEnds}
        choices={[
          { value: "one", label: text.one },
          {
            value: "all",
            label: text.everythingIn(label),
            ...(gives && { hint: text.everythingHint }),
          },
        ]}
        {...form.field("scope")}
      />
      {scope === "one" && part !== null && (
        <PickField
          key={part}
          label={text.which(label)}
          search={searchEntries(part)}
          {...form.field("entry")}
          isRequired
        />
      )}
      {gives && (
        <DateField
          label={text.lastDay}
          hint={text.lastDayHint}
          min={dayOf(useNow(), clock.timeZone)}
          {...form.field("lastDay")}
        />
      )}
    </FormDialog>
  );
}
