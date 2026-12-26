import { Disclosure, GroupField, LongTextField, TextField } from "@repo/ui";
import { useState } from "react";

import { Picture } from "../fields/files.tsx";
import { readImage } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { useSite } from "../shell/site.ts";
import type { Seo } from "./draft.ts";
import { words } from "./editor-words.ts";

interface SharingProps {
  language: string;
  seo: Seo;
  /** What people see where staff wrote nothing. */
  fallback: Seo;
  /** Gets how to make it from what is there by then. */
  onChange: (change: (now: Seo) => Seo) => void;
}

/** How the page looks in search results and when somebody sends its link to a friend. */
export function Sharing({ language, seo, fallback, onChange }: SharingProps) {
  const text = useWords(words);
  const { address } = useSite();
  const [isOpen, setIsOpen] = useState(false);
  const image = readImage(seo.image ?? fallback.image ?? null);
  const title = seo.title ?? fallback.title ?? "";
  const description = seo.description ?? fallback.description ?? "";
  const set = (change: Partial<Seo>) => onChange((now) => ({ ...now, ...change }));
  return (
    <Disclosure title={text.sharing} summary={title} isOpen={isOpen} onOpenChange={setIsOpen}>
      <div className="grid gap-5 pt-2 pb-4">
        <p className="text-muted-foreground max-w-prose text-pretty">{text.sharingWhy}</p>
        <figure aria-label={text.sharedLink} className="border-border max-w-md border">
          {image && <img src={image.url} alt="" className="aspect-[1.91] w-full object-cover" />}
          <figcaption className="px-3 py-2.5">
            <p className="text-muted-foreground text-xs">{new URL(address).host}</p>
            <p className="line-clamp-2 font-semibold">{title || text.untitled}</p>
            <p className="text-muted-foreground line-clamp-2">{description}</p>
          </figcaption>
        </figure>
        <TextField
          label={text.title}
          lang={language}
          placeholder={fallback.title ?? ""}
          value={seo.title ?? ""}
          onChange={(next) => set({ title: next || null })}
        />
        <LongTextField
          label={text.description}
          lang={language}
          rows={2}
          hint={seo.description === null ? fallback.description : undefined}
          value={seo.description ?? ""}
          onChange={(next) => set({ description: next || null })}
        />
        <GroupField label={text.picture}>
          <Picture
            image={readImage(seo.image)}
            readOnly={false}
            library={language}
            onChange={(change) =>
              onChange((now) => {
                const next = change(readImage(now.image));
                return { ...now, image: next && { $image: { ...next } } };
              })
            }
          />
        </GroupField>
      </div>
    </Disclosure>
  );
}
