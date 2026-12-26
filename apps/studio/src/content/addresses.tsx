import { Button, Disclosure } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { entryQuery } from "./data.ts";
import type { Opened } from "./draft.ts";
import { words } from "./editor-words.ts";

interface AddressesProps {
  entry: { collection: string; id: string };
  addresses: Opened["addresses"];
  /** Links to the page of visitors are for whoever may publish it. */
  canFree: boolean;
}

/** Links to an address that a page had before still lead to it. That is worth knowing, and rarely changed. */
export function Addresses({ entry, addresses, canFree }: AddressesProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const old = addresses.filter(({ isCurrent }) => !isCurrent);
  if (!old.length) return null;
  return (
    <Disclosure title={text.oldAddresses(old.length)} isOpen={isOpen} onOpenChange={setIsOpen}>
      <div className="grid gap-3 pt-2 pb-4">
        <p className="text-muted-foreground max-w-prose text-pretty">{text.oldAddressesWhy}</p>
        <ul className="divide-border border-border divide-y border-y">
          {old.map(({ field, language, slug }) => (
            <li
              key={`${language} ${field} ${slug}`}
              className="flex items-center justify-between gap-4 py-1"
            >
              <span className="min-w-0 wrap-anywhere">{slug}</span>
              {canFree && (
                <Button
                  variant="quiet"
                  label={text.letGo}
                  about={slug}
                  onAction={async () => {
                    await api.call("content.free_address", { ...entry, field, language, slug });
                    await client.invalidateQueries({
                      queryKey: entryQuery(entry.collection, entry.id).queryKey,
                    });
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      </div>
    </Disclosure>
  );
}
