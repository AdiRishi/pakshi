import { hasOwnWords, isSameEverywhere } from "@repo/definition";
import {
  ChecksField,
  FormDialog,
  Notice,
  useForm,
  useFormat,
  type Action,
  type Selected,
} from "@repo/ui";
import { Trash2, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Titles } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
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
  const close = () => setPublishing(undefined);
  const bulkActions: ManyActions = (choice) => {
    const count = number(choice.count);
    return [
      ...ofSite.actionsFor(choice, () => true),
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
      actions.length || can.publish || can.delete ? choiceIn(options, bulkActions) : undefined,
    dialog: publishing ? (
      <PublishDialog {...options} choice={publishing} onClose={close} />
    ) : (
      ofSite.dialog
    ),
  };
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
