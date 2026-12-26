import { Facts, FormDialog, Loaded, Section, TextField, toast, useForm, useFormat } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { letters, lettersOfQuery, refreshLetters } from "./data.ts";
import type { LettersOfPerson } from "./pretended.ts";
import { words } from "./words.ts";

interface LettersOfProps {
  person: { readonly id: string; readonly name: string };
}

/** Whether somebody gets letters, and what proves that they wanted them. */
export function LettersOf({ person }: LettersOfProps) {
  const { id, name } = person;
  const text = useWords(words);
  const client = useQueryClient();
  const canEdit = useCan()("people.edit");
  const query = useQuery(lettersOfQuery(id));
  const [isAdding, setIsAdding] = useState(false);
  const gets = query.data?.is === "gets";
  const canAdd = query.data !== undefined && query.data.is !== "unreachable";
  return (
    <Section
      title={text.ofPerson}
      action={
        !canEdit || !canAdd
          ? undefined
          : gets
            ? {
                label: text.stopPerson,
                onAction: async () => {
                  await letters.call("letters.stop_person", { person: id });
                  toast.success(text.isStoppedFor(name));
                  await refreshLetters(client);
                },
              }
            : { label: text.wants, onAction: () => setIsAdding(true) }
      }
    >
      <Loaded from={query}>{(state) => <State state={state} />}</Loaded>
      {isAdding && <TheyWant person={person} onClose={() => setIsAdding(false)} />}
    </Section>
  );
}

function State({ state }: { state: LettersOfPerson }) {
  const text = useWords(words);
  const { moment, momentInside, number } = useFormat();
  if (state.is === "never") return <p>{text.never}</p>;
  if (state.is === "asked") return <p>{text.asked(momentInside(state.at))}</p>;
  if (state.is === "left") return <p>{text.hasLeft[state.how](momentInside(state.at))}</p>;
  if (state.is === "unreachable") return <p>{text.unreachable(momentInside(state.at))}</p>;
  const { at, where, words: said, confirmedAt, got, lastAt } = state;
  return (
    <>
      <p>{text.gets}</p>
      <Facts
        items={[
          [text.saidYes, moment(at)],
          [text.where, where],
          [text.toWhat, said],
          [text.confirmed, confirmedAt !== null && moment(confirmedAt)],
          [
            text.got,
            lastAt === null ? number(got) : text.lastOne(number(got), momentInside(lastAt)),
          ],
        ]}
      />
    </>
  );
}

/** For somebody who said so outside of the website. */
function TheyWant({ person: { id, name }, onClose }: LettersOfProps & { onClose: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const form = useForm({
    saved: { how: "" },
    required: ["how"],
    save: async ({ how }) => {
      await letters.call("letters.add_person", { person: id, how });
      await refreshLetters(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.wantsTitle(name)}
      description={text.wantsWhy}
      submit={text.wantsConfirm}
      done={text.isAdded(name)}
    >
      <TextField label={text.how} hint={text.howHint} {...form.field("how")} />
    </FormDialog>
  );
}
