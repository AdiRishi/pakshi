import { labelOf } from "@repo/definition";
import {
  ActionMenu,
  Button,
  Facts,
  Loaded,
  Notice,
  SidePanel,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Reply } from "lucide-react";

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
import { useSiteActions } from "./site-actions.tsx";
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
  opened: Answer<"records.open">;
  onGone: () => void;
}

function AnswerOf({ collection, opened: { record, titles }, onGone }: AnswerOfProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { name: site } = useSite();
  const describe = useDescribe();
  const { answers: _, ...fields } = collection.fields;
  const actions = useSiteActions({ collection, record, titles });
  const deleting = useDeleting(collection, record, async () => onGone());
  const { values, deletedAt } = record;

  const given = Object.entries(fields).filter(([name]) => !isBlank(values[name]));
  /** Where the answer goes: the first email address that the visitor wrote. */
  const [to] = given.flatMap(([name, field]) =>
    field.kind === "text" && field.format === "email" ? [readText(values[name]) ?? ""] : [],
  );
  const quoted = given
    .map(([name, field]) => {
      const said = describe(field, values[name], titles).replaceAll("\n", "\n> ");
      return `> ${labelOf(name, field)}: ${said}`;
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
    </>
  );
}
