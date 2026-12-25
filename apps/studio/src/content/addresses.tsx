import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { entryQuery } from "./data.ts";
import type { Opened } from "./draft.ts";

type Address = Opened["addresses"][number];

interface AddressesProps {
  entry: { collection: string; id: string };
  addresses: readonly Address[];
}

/** Links to an address that a page had before still lead to it. That is worth knowing, and rarely changed. */
export function Addresses({ entry, addresses }: AddressesProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const old = addresses.filter(({ isCurrent }) => !isCurrent);
  const free = useMutation({
    mutationFn: ({ field, language, slug }: Address) =>
      api.call("content.free_address", { ...entry, field, language, slug }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: entryQuery(entry.collection, entry.id).queryKey }),
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  if (!old.length) return null;
  return (
    <details className="border-line mt-10 border-t pt-6">
      <summary className="font-medium">{t("addresses.title", { count: old.length })}</summary>
      <p className="text-muted-foreground mt-2 max-w-[60ch] text-pretty">{t("addresses.help")}</p>
      <ul className="divide-line mt-3 divide-y">
        {old.map((address) => (
          <li
            key={`${address.language} ${address.field} ${address.slug}`}
            className="flex items-center justify-between gap-4 py-2"
          >
            <span className="min-w-0 wrap-anywhere">{address.slug}</span>
            <Button
              variant="quiet"
              pending={free.isPending && free.variables === address}
              onClick={() => free.mutate(address)}
            >
              {t("addresses.free")}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
