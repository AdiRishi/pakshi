import { Dialog, Loading, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import * as z from "zod/mini";

import { api } from "../api.ts";
import { inLanguages, useWords } from "../i18n/words.ts";
import { ActionDialog } from "../records/site-actions.tsx";
import { useCollection, type Action } from "../shell/site.ts";

export const actionRequest = z.object({
  kind: z.literal("action"),
  collection: z.string(),
  id: z.string(),
  action: z.string(),
  initial: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

type Request = z.infer<typeof actionRequest>;

const words = inLanguages({
  en: { unavailable: "This action isn't available for this record." },
  fr: { unavailable: "Cette action n'est pas disponible pour cette fiche." },
});

function canPrefill({ input }: Action, initial: Request["initial"]) {
  return Object.entries(initial).every(([name, value]) => {
    const field = input[name];
    if (!field || ("staff" in field && field.staff !== "edit")) return false;
    switch (field.kind) {
      case "text":
        return typeof value === "string";
      case "number":
      case "boolean":
        return typeof value === field.kind;
      case "select":
        return !field.many && typeof value === "string" && field.options.includes(value);
      default:
        return false;
    }
  });
}

interface RequestedActionProps {
  request: Request;
  onDone: () => void;
  onClose: () => void;
}

export function RequestedAction({ request, onDone, onClose }: RequestedActionProps) {
  const { unavailable } = useWords(words);
  const { explain } = useUi();
  const collection = useCollection(request.collection);
  const action = collection?.actions.find(({ name }) => name === request.action);
  const { id, initial } = request;
  const enabled =
    collection &&
    (collection.made === "records" || collection.made === "form") &&
    action &&
    canPrefill(action, initial);
  // Keep the version on display even if another query refreshes the same record.
  const { data, error, isLoading } = useQuery({
    queryKey: ["studio.action", request.collection, id],
    queryFn: ({ signal }) =>
      api.call("records.open", { collection: request.collection, id }, { signal }),
    enabled: Boolean(enabled),
    staleTime: "static",
    gcTime: 0,
  });
  if (isLoading) return <Loading />;
  if (
    !enabled ||
    !data ||
    data.record.deletedAt !== null ||
    !data.record.actions.includes(action.name)
  )
    return (
      <Dialog
        isOpen
        title={unavailable}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        {error && explain(error)}
      </Dialog>
    );
  return (
    <ActionDialog
      collection={collection}
      action={action}
      record={data.record}
      titles={data.titles}
      initial={initial}
      onDone={onDone}
      onClose={onClose}
    />
  );
}
