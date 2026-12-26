import { categoriesCollection, hasOwnWords, isSameEverywhere, labelOf } from "@repo/definition";
import {
  ChecksField,
  FormDialog,
  Notice,
  PickField,
  RadioField,
  useForm,
  useFormat,
  type Action,
  type Found,
  type Selected,
} from "@repo/ui";
import { Trash2, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Titles } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { useChoices } from "../lists/filters.ts";
import { useManyActions } from "../many/site-actions.tsx";
import {
  choiceIn,
  useSend,
  type Choice,
  type ListNow,
  type ManyActions,
} from "../many/use-send.ts";
import { words } from "../many/words.ts";
import { useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";

interface Options extends ListNow {
  readonly collection: Collection;
  readonly titles: Titles;
}

interface ManyEntries {
  readonly bulkActions: ((selected: Selected) => readonly Action[]) | undefined;
  /** The form of what somebody has pressed. */
  readonly dialog: ReactNode;
}

/** What staff can do to many entries at once. */
export function useManyEntries(options: Options): ManyEntries {
  const { name: collection, can, actions } = options.collection;
  const text = useWords(words);
  const { number } = useFormat();
  const { languages } = useSite();
  const send = useSend(options);
  const ofSite = useManyActions(options);
  const [publishing, setPublishing] = useState<Choice>();
  const [putting, setPutting] = useState<Putting>();
  const close = () => {
    setPublishing(undefined);
    setPutting(undefined);
  };
  const links = can.change ? linksOf(options.collection) : [];
  const bulkActions: ManyActions = (choice) => {
    const count = number(choice.count);
    return [
      ...ofSite.actionsFor(choice, () => true),
      ...links.map(({ name, label, to }) => ({
        label: `${label}…`,
        onAction: () => setPutting({ choice, name, label, to }),
      })),
      ...(can.publish
        ? [
            { label: text.publish, onAction: () => setPublishing(choice) },
            {
              label: text.takeOffline,
              onAction: () =>
                send(
                  {
                    call: "content.unpublish",
                    input: { collection, languages },
                    label: text.takeOffline,
                  },
                  choice,
                ),
              asks: {
                kind: "publish",
                question: text.offlineTitle(count),
                consequence: text.offlineWhy,
                confirm: text.offlineConfirm(count),
              },
            } as const,
          ]
        : []),
      ...(can.delete
        ? [
            {
              label: text.delete,
              icon: <Trash2 aria-hidden />,
              onAction: () =>
                send({ call: "content.delete", input: { collection }, label: text.delete }, choice),
              asks: {
                kind: "delete",
                question: text.deleteTitle(count),
                consequence: text.deleteEntries,
                confirm: text.deleteConfirm(count),
              },
            } as const,
          ]
        : []),
    ];
  };
  return {
    bulkActions:
      actions.length || links.length || can.publish || can.delete
        ? choiceIn(options, bulkActions)
        : undefined,
    dialog: publishing ? (
      <PublishDialog {...options} choice={publishing} onClose={close} />
    ) : putting ? (
      <PutDialog {...options} {...putting} onClose={close} />
    ) : (
      ofSite.dialog
    ),
  };
}

/** Something that an entry can be in with others, such as a category. */
interface Link {
  /** The reference that names it. */
  readonly name: string;
  readonly label: string;
  readonly to: string;
}
interface Putting extends Link {
  readonly choice: Choice;
}

/** What a category puts first is chosen for each one, and never the same for several. */
const linksOf = ({ name: collection, fields }: Collection): readonly Link[] =>
  collection === categoriesCollection
    ? []
    : Object.entries(fields).flatMap(([name, field]) =>
        field.kind === "reference" && field.many && field.staff !== "read"
          ? [{ name, label: labelOf(name, field), to: field.to }]
          : [],
      );

interface PutDialogProps extends Options, Putting {
  onClose: () => void;
}

/** Puts many entries into one thing, or takes them out of it. */
function PutDialog({ choice, name, label, to, onClose, ...options }: PutDialogProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const send = useSend(options);
  const search = useChoices(options.collection.name, "content");
  const count = number(choice.count);
  const form = useForm<{ target: Found | null; how: string | null }>({
    saved: { target: null, how: "in" },
    required: ["target"],
    save: async ({ target, how }) => {
      if (!target) return;
      const input = {
        collection: options.collection.name,
        field: name,
        target: target.value,
        isIn: how === "in",
      };
      await send({ call: "content.put_into", input, label }, choice);
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.linkTitle(label, count)}
      submit={text.linkConfirm(count)}
      needsPerson={{ kind: "publish", consequence: text.linkWhy }}
    >
      <PickField label={label} search={search(to)} {...form.field("target")} />
      <RadioField
        label={text.linkHow}
        choices={[
          { value: "in", label: text.linkIn },
          { value: "out", label: text.linkOut },
        ]}
        {...form.field("how")}
      />
    </FormDialog>
  );
}

/** What staff can do to many deleted ones at once. */
export function useManyDeleted(list: ListNow) {
  const text = useWords(words);
  const send = useSend(list);
  const input = { collection: list.collection.name };
  return choiceIn(list, (choice) => [
    {
      label: text.bringBack,
      icon: <Undo2 aria-hidden />,
      onAction: () => send({ call: "content.bring_back", input, label: text.bringBack }, choice),
    },
  ]);
}

interface PublishDialogProps extends Options {
  choice: Choice;
  onClose: () => void;
}

function PublishDialog({ choice, onClose, ...options }: PublishDialogProps) {
  const { collection } = options;
  const text = useWords(words);
  const { number } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const send = useSend(options);
  const isOne = isSameEverywhere(collection);
  const sharesItems = Object.values(collection.fields).some(hasOwnWords);
  const count = number(choice.count);
  const form = useForm<{ languages: readonly string[] }>({
    saved: { languages: isOne ? languages : [languages[0]] },
    required: ["languages"],
    save: async (chosen) => {
      const input = { collection: collection.name, languages: chosen.languages };
      await send({ call: "content.publish", input, label: text.publish }, choice);
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.publishTitle(count)}
      submit={text.publishConfirm(count)}
      needsPerson={{ kind: "publish", consequence: text.publishWhy }}
    >
      {languages.length > 1 && !isOne && (
        <ChecksField
          label={text.languages}
          choices={languages.map((value) => ({ value, label: languageName(value) }))}
          {...form.field("languages")}
        />
      )}
      {sharesItems && form.values.languages.length < languages.length && (
        <Notice tone="waiting" title={text.leftOut}>
          {text.leftOutWhy}
        </Notice>
      )}
    </FormDialog>
  );
}
