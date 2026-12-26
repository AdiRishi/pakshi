import { FormDialog, MediaField, TextField, toast, useForm, type Medium } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { refreshMedia, uploadFile } from "./data.ts";
import type { Opened } from "./medium-page.tsx";
import { words } from "./words.ts";

interface ReplaceDialogProps {
  opened: Opened;
  onClose: () => void;
}

interface Proportions {
  readonly width: number;
  readonly height: number;
}
/** A page that cuts both in the same way shows about the same part of them. */
const isAlike = (one: Proportions, other: Proportions) =>
  Math.abs(one.width / one.height - other.width / other.height) < 0.02;

/** Puts another file in the place of this one. It says first what that changes. */
export function ReplaceDialog({ opened, onClose }: ReplaceDialogProps) {
  const { medium, uses, hidden, isInVersions } = opened;
  const text = useWords(words);
  const client = useQueryClient();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const [size, setSize] = useState<Proportions>();
  const isPicture = medium.width > 0;
  const count = uses.length + hidden;
  const form = useForm<{ files: readonly Medium[] } & Record<`alt ${string}`, string>>({
    saved: {
      files: [],
      ...Object.fromEntries(languages.map((one) => [`alt ${one}`, medium.alt[one] ?? ""])),
    },
    required: ["files"],
    save: async ({ files: [next], ...alts }) => {
      if (!next) return;
      await api.call("media.replace", { id: medium.id, by: next.id });
      const alt = Object.fromEntries(
        languages.map((one) => [one, String(alts[`alt ${one}`] ?? "")]),
      );
      if (isPicture)
        await api.call("media.change", {
          id: medium.id,
          name: next.name,
          alt,
          focus: { x: 0.5, y: 0.5 },
        });
      toast.success(text.isReplaced);
      onClose();
      await refreshMedia(client);
    },
  });
  const [next] = form.values.files;
  const said = [...new Set(uses.flatMap(({ alt }) => alt.map(({ text: words }) => words)))].filter(
    (one) => !Object.values(medium.alt).includes(one),
  );
  const why = [text.replaceWhy, isInVersions && text.versionsToo].filter(Boolean).join(" ");
  return (
    <FormDialog
      isOpen
      isWide
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.replaceTitle(medium.name)}
      submit={text.replaceOn(count)}
      needsPerson={{ kind: "publish", consequence: why }}
    >
      <MediaField
        label={text.newFile}
        upload={uploadFile}
        {...(isPicture && { accept: "image/*" })}
        {...form.field("files")}
      />
      {isPicture && next && (
        <>
          <div className="grid grid-cols-2 gap-4">
            {(
              [
                [text.before, medium.url],
                [text.now, next.url],
              ] as const
            ).map(([name, url]) => (
              <figure key={name} className="grid content-start justify-items-start gap-1">
                <figcaption className="text-muted-foreground text-xs">{name}</figcaption>
                <img
                  src={url}
                  alt=""
                  className="bg-muted max-h-56 max-w-full"
                  onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                    if (url === next.url) setSize({ width: naturalWidth, height: naturalHeight });
                  }}
                />
              </figure>
            ))}
          </div>
          {size && !isAlike(size, medium) && <p>{text.otherProportions}</p>}
          <fieldset className="grid gap-4">
            <legend className="mb-3 font-semibold">{text.stillTrue}</legend>
            {languages.map((one) => (
              <TextField
                key={one}
                {...form.field(`alt ${one}`)}
                lang={one}
                label={languages.length > 1 ? text.describeIn(languageName(one)) : text.describe}
              />
            ))}
            {said.length > 0 && (
              <div>
                <p>{text.pagesSay}</p>
                <ul className="text-muted-foreground list-disc ps-5">
                  {said.map((one) => (
                    <li key={one}>{one}</li>
                  ))}
                </ul>
              </div>
            )}
          </fieldset>
        </>
      )}
    </FormDialog>
  );
}
