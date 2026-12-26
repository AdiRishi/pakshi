import { isSameEverywhere } from "@repo/definition";
import { ChecksField, FormDialog, useForm, useFormat, type Action, type Selected } from "@repo/ui";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Titles } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { useManyActions } from "../many/site-actions.tsx";
import { useSend, type ChosenIn } from "../many/use-send.ts";
import { words } from "../many/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";

interface Options extends ChosenIn {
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
  const [publishing, setPublishing] = useState<Selected>();
  const close = () => setPublishing(undefined);
  const bulkActions = (selected: Selected): readonly Action[] => {
    const count = number(selected.count);
    return [
      ...ofSite.actionsFor(selected, () => true),
      ...(can.publish
        ? [
            { label: text.publish, onAction: () => setPublishing(selected) },
            {
              label: text.takeOffline,
              onAction: () =>
                send(
                  {
                    call: "content.unpublish",
                    input: { collection, languages },
                    label: text.takeOffline,
                  },
                  selected,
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
                send(
                  { call: "content.delete", input: { collection }, label: text.delete },
                  selected,
                ),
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
    bulkActions: actions.length || can.publish || can.delete ? bulkActions : undefined,
    dialog: publishing ? (
      <PublishDialog {...options} selected={publishing} onClose={close} />
    ) : (
      ofSite.dialog
    ),
  };
}

interface PublishDialogProps extends Options {
  selected: Selected;
  onClose: () => void;
}

function PublishDialog({ selected, onClose, ...options }: PublishDialogProps) {
  const { collection } = options;
  const text = useWords(words);
  const { number } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const send = useSend(options);
  const isOne = isSameEverywhere(collection);
  const count = number(selected.count);
  const form = useForm<{ languages: readonly string[] }>({
    saved: { languages: isOne ? languages : [languages[0]] },
    required: ["languages"],
    save: async (chosen) => {
      const input = { collection: collection.name, languages: chosen.languages };
      await send({ call: "content.publish", input, label: text.publish }, selected);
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
    </FormDialog>
  );
}
