import { labelOf, openFields, sentByVisitors } from "@repo/definition";
import {
  ActionMenu,
  Button,
  Facts,
  FormDialog,
  Loaded,
  Notice,
  SidePanel,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Reply } from "lucide-react";
import { useState } from "react";

import type { Answer } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { useDescribe } from "../fields/describe.ts";
import { Show } from "../fields/show.tsx";
import { isBlank, readItems, readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { Notes } from "../notes/notes.tsx";
import { useSite, type Collection } from "../shell/site.ts";
import { recordQuery } from "./data.ts";
import { useDeleting } from "./delete.ts";
import { RecordFields } from "./record-fields.tsx";
import { useSiteActions } from "./site-actions.tsx";
import { editable } from "./use-record-form.ts";
import { useSavedRecord } from "./use-saved-record.ts";
import { words } from "./words.ts";

interface AnswerPanelProps {
  collection: Collection;
  id: string | undefined;
  /** Those in the table, in its order. */
  ids: readonly string[];
  onOpen: (id: string | undefined) => void;
}

/** One answer beside the table that it is in, so that somebody can read them one after another. */
export function AnswerPanel({ collection, id, ids, onOpen }: AnswerPanelProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const query = useQuery({ ...recordQuery(collection.name, id ?? ""), enabled: id !== undefined });
  const record = query.data?.record;
  const at = id === undefined ? -1 : ids.indexOf(id);
  const step = (label: string, to: string | undefined, icon: Action["icon"]) => (
    <Button
      isIconOnly
      variant="quiet"
      label={label}
      icon={icon}
      isDisabled={at < 0 || to === undefined}
      onAction={() => onOpen(to)}
    />
  );
  return (
    <SidePanel
      isWide
      isOpen={id !== undefined}
      onOpenChange={(isOpen) => {
        if (!isOpen) onOpen(undefined);
      }}
      title={record?.title || collection.label}
      description={record && text.sentOn(momentInside(record.createdAt))}
    >
      <div className="flex gap-1">
        {step(text.previous, ids[at - 1], <ChevronLeft aria-hidden className="rtl:-scale-x-100" />)}
        {step(text.next, ids[at + 1], <ChevronRight aria-hidden className="rtl:-scale-x-100" />)}
      </div>
      <Loaded from={query}>
        {(opened) => (
          <AnswerOf
            key={opened.record.id}
            collection={collection}
            opened={opened}
            onGone={() => onOpen(undefined)}
          />
        )}
      </Loaded>
    </SidePanel>
  );
}

interface AnswerOfProps {
  collection: Collection;
  opened: Pick<Answer<"records.open">, "record" | "titles">;
  onGone: () => void;
}

function AnswerOf({ collection, opened: { record, titles }, onGone }: AnswerOfProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { name: site } = useSite();
  const describe = useDescribe();
  const { answers: _, ...fields } = collection.fields;
  const [isChanging, setIsChanging] = useState(false);
  const actions = useSiteActions({ collection, record, titles });
  const deleting = useDeleting(collection, record, async () => onGone());
  const { values, deletedAt } = record;

  const given = Object.entries(fields).filter(([name]) => !isBlank(values[name]));
  // What is private stays in Studio, so the reply neither quotes it nor goes to it.
  const open = Object.entries(openFields(sentByVisitors(fields)));
  /** Where the answer goes: the first email address that the visitor wrote. */
  const [to] = open.flatMap(([name, field]) =>
    field.kind === "text" && field.format === "email" ? (readText(values[name]) ?? []) : [],
  );
  const quoted = open
    .flatMap(([name, field]) => {
      const said = describe(field, values[name], titles).replaceAll("\n", "\n> ");
      return said ? [`> ${labelOf(name, field)}: ${said}`] : [];
    })
    .join("\n");
  const subject = encodeURIComponent(text.subject(collection.label, site));
  const mail = `mailto:${encodeURIComponent(to ?? "")}?subject=${subject}&body=${encodeURIComponent(`\n\n${quoted}`)}`;

  return (
    <>
      {deletedAt === null ? (
        <div className="flex flex-wrap gap-2">
          {to && (
            <Button
              variant="solid"
              label={text.answerByEmail}
              icon={<Reply aria-hidden />}
              link={<Anchor href={mail} />}
            />
          )}
          {actions.actions.map((action) => (
            <Button key={action.label} {...action} />
          ))}
          {collection.can.change && (
            <Button label={text.change} onAction={() => setIsChanging(true)} />
          )}
          <ActionMenu label={text.delete} groups={[deleting]} />
        </div>
      ) : (
        <Notice title={text.wasDeleted(momentInside(deletedAt))} actions={deleting}>
          {text.wasDeletedWhy}
        </Notice>
      )}
      <Facts
        items={[
          ...given.map(
            ([name, field]) =>
              [
                labelOf(name, field),
                <Show key={name} field={field} value={values[name]} titles={titles} />,
              ] as const,
          ),
          // Each beside its question as it was asked.
          ...readItems(values["answers"]).map(
            (item) =>
              [
                readText(item["question"]) ?? "",
                <span key={item.id} className="whitespace-pre-line">
                  {readText(item["answer"])}
                </span>,
              ] as const,
          ),
        ]}
      />
      <Notes about={{ kind: "entry", collection: collection.name, id: record.id }} />
      {actions.dialog}
      {isChanging && (
        <ChangeAnswer
          collection={collection}
          opened={{ record, titles }}
          onClose={() => setIsChanging(false)}
        />
      )}
    </>
  );
}

interface ChangeAnswerProps {
  collection: Collection;
  opened: Pick<Answer<"records.open">, "record" | "titles">;
  onClose: () => void;
}

/** What the team keeps beside an answer, such as whether somebody has dealt with it. */
function ChangeAnswer({ collection, opened: { record, titles }, onClose }: ChangeAnswerProps) {
  const text = useWords(words);
  const form = useSavedRecord({ collection, record, onSaved: onClose });
  return (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={record.title || collection.label}
      submit={text.save}
    >
      <RecordFields
        collection={collection.name}
        fields={editable(collection.fields)}
        form={form}
        titles={titles}
      />
    </FormDialog>
  );
}
