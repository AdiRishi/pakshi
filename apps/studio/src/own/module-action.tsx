import { labelOf } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffRefusal, type ModuleActionReview } from "@repo/staff-client";
import { Facts, FormDialog, toast, useForm, useUi } from "@repo/ui";
import { useEffect, useState } from "react";
import * as z from "zod/mini";

import { api } from "../api.ts";
import { words as fieldWords } from "../fields/words.ts";
import { inLanguages, useWords } from "../i18n/words.ts";

export const moduleActionRequest = z.object({
  kind: z.literal("module-action"),
  operation: z.string(),
  input: z.record(z.string(), z.json()),
});

export type ModuleActionRequest = z.infer<typeof moduleActionRequest>;

const words = inLanguages({
  en: {
    check: "Check these details before you confirm.",
    now: "This happens as soon as you confirm.",
    done: (action: string) => `“${action}” is done`,
    unconfirmed:
      "Studio didn't get an answer, so this may already be done. Close this and check the page before you try again.",
  },
  fr: {
    check: "Vérifiez ces détails avant de confirmer.",
    now: "L'action a lieu dès que vous confirmez.",
    done: (action) => `L'action « ${action} » est terminée`,
    unconfirmed:
      "Studio n'a pas reçu de réponse, donc l'action est peut-être déjà faite. Fermez cette fenêtre et vérifiez la page avant de réessayer.",
  },
});

interface ModuleActionDialogProps {
  review: ModuleActionReview;
  /** The installed page's title, which the frame can't choose. */
  page: string;
  onClose: () => void;
}

export function ModuleActionDialog({ review, page, onClose }: ModuleActionDialogProps) {
  const text = useWords(words);
  const { yes, no, nothing } = useWords(fieldWords);
  const { explain } = useUi();
  const [isUsed, setIsUsed] = useState(false);
  useEffect(() => {
    // On a phone, the message about the last action would cover the buttons.
    toast.dismiss();
  }, []);
  const { label, input } = review;
  const form = useForm({
    saved: {},
    save: async () => {
      try {
        await api.confirmModuleAction(review);
      } catch (error) {
        // A review works once. Only a missing code is refused before that, so staff can try again.
        const needsCode = error instanceof StaffRefusal && error.code === "second_step";
        setIsUsed(!needsCode);
        if (!(error instanceof StaffRefusal)) return { problem: text.unconfirmed };
        // Studio reloads the page with the new permissions, which would close this dialog unread.
        if (error.code === "not_allowed") {
          toast.error(explain(error));
          onClose();
        }
        return { problem: explain(error) };
      }
    },
  });
  // Staff have to see everything that is sent, and Facts leaves out an empty value.
  const shown = (value: Json) => {
    if (value === null || value === "") return nothing;
    if (typeof value === "boolean") return value ? yes : no;
    return typeof value === "string" ? value : JSON.stringify(value);
  };
  const consequence = Object.keys(input).length ? text.check : text.now;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={label}
      description={page}
      submit={isUsed ? undefined : label}
      done={text.done(label)}
      needsPerson={isUsed ? undefined : { kind: "send", consequence }}
    >
      <Facts
        items={Object.entries(input).map(([name, value]) => [labelOf(name, {}), shown(value)])}
      />
    </FormDialog>
  );
}
