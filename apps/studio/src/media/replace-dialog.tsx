import { FormDialog, MediaField, TextField, toast, useForm, type Medium } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { api } from "../api.ts";
import { isRecording } from "../fields/player.tsx";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { mediumQuery, refreshMedia, uploadInPlaceOf } from "./data.ts";
import type { Opened } from "./medium-page.tsx";
import { Uses } from "./uses.tsx";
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
  const { medium, uses, hidden, isInVersions, accepts } = opened;
  const text = useWords(words);
  const usesId = useId();
  const client = useQueryClient();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const [size, setSize] = useState<Proportions>();
  const [upload] = useState(() => uploadInPlaceOf(opened));
  const [before] = useState(() => opened.former.map(({ id }) => id));
  const count = uses.length + hidden;
  const form = useForm<{ files: readonly Medium[] } & Record<`alt ${string}`, string>>({
    saved: {
      files: [],
      ...Object.fromEntries(languages.map((one) => [`alt ${one}`, medium.alt[one] ?? ""])),
    },
    required: ["files"],
    save: async ({ files: [next], ...alts }) => {
      if (!next) return;
      const alt = Object.fromEntries(
        languages.map((one) => [one, String(alts[`alt ${one}`] ?? "")]),
      );
      try {
        await api.call("media.replace", {
          id: medium.id,
          by: next.id,
          alt: next.kind === "image" ? alt : {},
        });
      } catch (error) {
        // The answer can get lost on its way back. The new file is in its place then.
        const now = await client.query(mediumQuery(medium.id)).catch(() => undefined);
        const isThere =
          now?.medium.name === next.name && now.former.some(({ id }) => !before.includes(id));
        if (!isThere) throw error;
      }
      toast.success(text.isReplaced);
      onClose();
      await refreshMedia(client);
    },
  });
  const [next] = form.values.files;
  const following = uses.filter(({ follows }) => follows).length;
  const isDescribed = Object.keys(medium.alt).length > 0;
  const hasOwn = uses.some(({ alt }) => alt.length > 0);
  const why = [
    text.replaceWhy,
    text.linksToo,
    isRecording(medium) && text.subtitlesGo,
    isInVersions && text.versionsToo,
  ]
    .filter(Boolean)
    .join(" ");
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
        upload={upload}
        {...(accepts.image
          ? { accept: "image/*" }
          : accepts.types && { accept: accepts.types.join(",") })}
        {...(accepts.maxMb !== null && { maxSize: accepts.maxMb * 1024 * 1024 })}
        {...form.field("files")}
      />
      {next?.kind === "image" && (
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
          {size && medium.width > 0 && !isAlike(size, medium) && <p>{text.otherProportions}</p>}
          <fieldset className="grid gap-4">
            <legend className="mb-3 font-semibold">
              {isDescribed ? text.stillTrue : text.describeNew}
            </legend>
            {languages.map((one) => (
              <TextField
                key={one}
                {...form.field(`alt ${one}`)}
                lang={one}
                label={languages.length > 1 ? text.describeIn(languageName(one)) : text.describe}
              />
            ))}
            {isDescribed && following > 0 && <p>{text.pagesFollow(following)}</p>}
            {hasOwn && <p>{text.pagesSay}</p>}
          </fieldset>
        </>
      )}
      <section aria-labelledby={usesId} className="grid gap-2">
        <h3 id={usesId}>{count ? text.changesOn(count) : text.usedNowhere}</h3>
        {uses.length > 0 && (
          <div className="max-h-96 overflow-y-auto">
            <Uses
              label={text.changesOn(count)}
              uses={uses}
              isBeside
              more={({ alt }) =>
                next?.kind === "image" &&
                [...new Set(alt.map(({ text: words }) => words))].map((words) => (
                  <q key={words} className="block">
                    {words}
                  </q>
                ))
              }
            />
          </div>
        )}
        {hidden > 0 && <p className="text-muted-foreground">{text.hidden(hidden)}</p>}
      </section>
    </FormDialog>
  );
}
