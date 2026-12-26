import { dayOf } from "@repo/definition/values";
import {
  Dialog,
  FormDialog,
  Loaded,
  MomentField,
  Notice,
  RadioField,
  SelectField,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { addDays, fromLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, useSiteLanguageName } from "../shell/site.ts";
import { letters, readersQuery, refreshLetters } from "./data.ts";
import { NotReady, useMissing } from "./not-ready.tsx";
import { countFor, type Readers } from "./pretended.ts";
import { words } from "./words.ts";

interface SendDialogProps {
  id: string;
  subject: string;
  /** The languages that the letter is in. */
  written: readonly string[];
  onClose: () => void;
}

/** Asks once before a letter goes out: who gets it, and when. */
export function SendDialog(props: SendDialogProps) {
  const text = useWords(words);
  const missing = useMissing();
  const query = useQuery(readersQuery);
  if (missing.length)
    return (
      <Dialog
        isOpen
        onOpenChange={(isOpen) => {
          if (!isOpen) props.onClose();
        }}
        title={text.sendTitle(props.subject)}
      >
        <NotReady />
      </Dialog>
    );
  return <Loaded from={query}>{(readers) => <Ask {...props} readers={readers} />}</Loaded>;
}

function Ask({ id, subject, written, readers, onClose }: SendDialogProps & { readers: Readers }) {
  const text = useWords(words);
  const { language } = useUi();
  const { number, momentInside } = useFormat();
  const languageName = useSiteLanguageName();
  const client = useQueryClient();
  const clock = useClock();
  const now = useNow();
  const timeOf = (when: string | null) => (when === null ? undefined : fromLocalInput(when, clock));

  const form = useForm<{
    who: "everybody" | "group" | null;
    group: string | null;
    others: "get" | "dont" | null;
    when: "now" | "later" | null;
    at: string | null;
  }>({
    saved: {
      who: "everybody",
      group: readers.groups[0]?.id ?? null,
      others: "get",
      when: "now",
      at: `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
    },
    required: ({ when }) => (when === "later" ? ["at"] : []),
    check: ({ when, at }) => ({
      at: when === "later" && (timeOf(at) ?? Infinity) <= Date.now() ? text.past : undefined,
    }),
    save: async () => {
      if (count === 0) return { problem: text.nobody };
      await letters.call("letters.send", { id, to, at: planned });
      toast.success(planned === null ? text.isGoing : text.isPlanned(momentInside(planned)));
      onClose();
      await refreshLetters(client);
      return undefined;
    },
  });
  const { who, group, others, when, at } = form.values;
  const planned = when === "later" ? (timeOf(at) ?? null) : null;
  const to = { group: who === "group" ? group : null, inOtherLanguage: others === "get" };
  const count = countFor(readers, to, written);
  const people = text.people(count, number(count));

  const chosen = readers.groups.find((one) => one.id === to.group)?.languages ?? readers.languages;
  const missing = Object.entries(chosen).filter(
    ([one, readsIt]) => readsIt > 0 && !written.includes(one),
  );
  const missed = missing.reduce((sum, [, readsIt]) => sum + readsIt, 0);
  const all = countFor(readers, { group: null, inOtherLanguage: true }, written);
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.sendTitle(subject)}
      submit={planned === null ? text.sendNow(people) : text.sendAt(momentInside(planned))}
      needsPerson={{
        kind: "send",
        consequence: planned === null ? text.noWayBack : text.untilThen,
      }}
    >
      {readers.groups.length > 0 && (
        <RadioField
          label={text.who}
          choices={[
            {
              value: "everybody",
              label: `${text.everybody}, ${text.people(all, number(all))}`,
              hint: text.everybodyHint,
            },
            { value: "group", label: text.group, hint: text.groupHint },
          ]}
          {...form.field("who")}
        />
      )}
      {who === "group" && (
        <SelectField
          label={text.whichGroup}
          choices={readers.groups.map((one) => {
            const inIt = countFor(readers, { group: one.id, inOtherLanguage: true }, written);
            return { value: one.id, label: `${one.name}, ${number(inIt)}` };
          })}
          {...form.field("group")}
        />
      )}
      {missed > 0 && written[0] !== undefined && (
        <RadioField
          label={text.others(
            missed,
            number(missed),
            new Intl.ListFormat(language, { type: "disjunction" }).format(
              missing.map(([one]) => languageName(one)),
            ),
          )}
          choices={[
            { value: "get", label: text.othersGet(languageName(written[0])) },
            { value: "dont", label: text.othersDont },
          ]}
          {...form.field("others")}
        />
      )}
      <RadioField
        label={text.whenAsk}
        choices={[
          { value: "now", label: text.now },
          { value: "later", label: text.later },
        ]}
        {...form.field("when")}
      />
      {when === "later" && <MomentField label={text.day} {...form.field("at")} />}
      {count === 0 && <Notice tone="waiting">{text.nobody}</Notice>}
    </FormDialog>
  );
}
