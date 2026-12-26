import type { Json, StoredImage } from "@repo/definition/wire";
import clsx from "clsx";
import { FileText, ImagePlus, Trash2, Upload } from "lucide-react";
import { createContext, use, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { formatBytes } from "../format/bytes.ts";
import { FromLibrary } from "../media/from-library.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { useFrame, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { Group } from "./group.tsx";
import { isRecording, Player } from "./player.tsx";
import { useUpload } from "./use-upload.ts";
import { readFile, readImage } from "./values.ts";

interface DropProps {
  /** For the file picker of the device, such as "image/*". */
  accept: string;
  action: string;
  hint: string;
  icon: ReactNode;
  upload: Pick<ReturnType<typeof useUpload>, "share" | "error" | "send" | "cancel">;
  /** What is there already. The button then replaces it. */
  children?: ReactNode;
  /** Takes away what is there. */
  remove?: ReactNode;
  /** Chooses what the library has already. */
  library?: ReactNode;
}

/** A place to drop a file on, or to choose one. */
export function Drop({ accept, action, hint, icon, upload, children, remove, library }: DropProps) {
  const { t, i18n } = useTranslation();
  const explain = useExplain();
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const { share, error, send, cancel } = upload;

  function drop(event: DragEvent) {
    event.preventDefault();
    setIsOver(false);
    const [file] = event.dataTransfer.files;
    if (file) send(file);
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={drop}
      className={clsx(
        "rounded-xl transition-colors duration-150",
        isOver && "bg-accent-wash",
        !children && "outline-control/70 p-4 outline-1 -outline-offset-1 outline-dashed",
      )}
    >
      {children}
      <div className={clsx("flex flex-wrap items-center gap-x-4 gap-y-2", children && "mt-3")}>
        {share === undefined ? (
          <>
            <Button icon={icon} onClick={() => input.current?.click()}>
              {action}
            </Button>
            {library}
            {children ? remove : <p className="text-muted-foreground text-sm">{hint}</p>}
          </>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <progress
              value={share}
              max={1}
              aria-label={t("files.sending")}
              className="[&::-webkit-progress-bar]:bg-wash [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full"
            />
            <span className="w-11 text-right">
              {share.toLocaleString(i18n.language, { style: "percent" })}
            </span>
            <Button variant="quiet" onClick={cancel}>
              {t("common.cancel")}
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger mt-2 text-sm">
          {explain(error)}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          if (file) send(file);
          target.value = "";
        }}
      />
    </div>
  );
}

type Descriptions = Readonly<Record<string, string>>;
/** What the library says about the pictures of the entry that somebody has open, by their ID. */
export const Described = createContext<Readonly<Record<string, Descriptions>>>({});

/** A picture with the words that stand in for it. */
export function Picture({
  image,
  readOnly,
  library,
  onChange,
}: {
  image: StoredImage | undefined;
  readOnly: boolean;
  /** Offers the library, whose descriptions are in this language. `null` for a private picture. */
  library: string | null;
  /** Gets how to make the picture from the one that is there by then. */
  onChange: (change: (now: StoredImage | undefined) => StoredImage | null) => void;
}) {
  const { t } = useTranslation();
  const [first] = useSite().languages;
  const described = use(Described);
  const [picked, setPicked] = useState<{ id: string; alt: Descriptions }>();
  const alts = image && (picked?.id === image.id ? picked.alt : described[image.id]);
  const said = library === null ? undefined : (alts?.[library] ?? alts?.[first]);
  const upload = useUpload({ image: true, types: null, maxMb: null }, (file) =>
    onChange(() => ({
      id: file.id,
      url: file.url,
      width: file.width,
      height: file.height,
      alt: "",
      focus: { x: 0.5, y: 0.5 },
    })),
  );
  if (!image && readOnly) return <p className="text-muted-foreground">{t("fields.nothing")}</p>;
  return (
    <div className="grid gap-4">
      {!readOnly || image ? (
        <Drop
          accept="image/*"
          action={t(image ? "files.otherPicture" : "files.choosePicture")}
          hint={t("files.dropPicture")}
          icon={<ImagePlus aria-hidden />}
          upload={upload}
          library={
            library !== null && (
              <FromLibrary
                wanted={{ kind: "picture" }}
                onPick={({ id, url, width, height, focus, alt }) => {
                  setPicked({ id, alt });
                  onChange(() => ({ id, url, width, height, focus, alt: "" }));
                }}
              />
            )
          }
          remove={
            <Button
              variant="quiet"
              icon={<Trash2 aria-hidden />}
              onClick={() => onChange(() => null)}
            >
              {t("files.removePicture")}
            </Button>
          }
        >
          {image && (
            <div className="relative w-fit max-w-full">
              <img
                src={image.url}
                alt={image.alt || t("fields.picture")}
                className="bg-wash max-h-60 max-w-full rounded-xl"
              />
            </div>
          )}
        </Drop>
      ) : null}
      {image && (
        <TextField
          label={t("files.alt")}
          help={
            image.alt
              ? said
                ? t("files.altOwn", { said })
                : t("files.altHelp")
              : t(said ? "files.altFromLibrary" : "files.altLater")
          }
          placeholder={said}
          value={image.alt}
          readOnly={readOnly}
          onChange={({ target }) => onChange((now) => (now ? { ...now, alt: target.value } : null))}
        />
      )}
    </div>
  );
}

/** The same change for the value of a field. */
export const changeImage =
  (change: (now: StoredImage | undefined) => StoredImage | null) =>
  (now: Json | undefined): Json => {
    const image = change(readImage(now));
    return image && { $image: { ...image } };
  };

/** The language of the library's descriptions, for a field whose files visitors may see. */
export function useLibraryIn({ field }: Pick<EditProps, "field">) {
  const { area, language } = useEditing();
  return area === "content" && !("private" in field && field.private) ? language : null;
}

export function ImageField(props: EditProps<"image">) {
  const { readOnly } = useEditing();
  const library = useLibraryIn(props);
  return (
    <Group {...useFrame(props)}>
      <Picture
        image={readImage(props.value)}
        readOnly={readOnly}
        library={library}
        onChange={(change) => props.onChange(changeImage(change))}
      />
    </Group>
  );
}

export function FileField(props: EditProps<"file">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const { locale } = useClock();
  const { types, maxMb } = props.field;
  const file = readFile(props.value);
  const library = useLibraryIn(props);
  const upload = useUpload(
    { image: false, types: types ?? null, maxMb: maxMb ?? null },
    ({ id, url, name, type, bytes }) => props.onChange({ $stored: { id, url, name, type, bytes } }),
  );
  return (
    <Group {...useFrame(props)}>
      <Drop
        accept={(types ?? []).join(",")}
        action={t(file ? "files.otherFile" : "files.chooseFile")}
        hint={
          maxMb === undefined
            ? t("files.dropFile")
            : t("files.dropFileUpTo", { size: formatBytes(maxMb * 1024 * 1024, locale) })
        }
        icon={<Upload aria-hidden />}
        upload={upload}
        library={
          library !== null && (
            <FromLibrary
              wanted={{
                kind: "all",
                ...(types && { types }),
                ...(maxMb !== undefined && { maxBytes: maxMb * 1024 * 1024 }),
              }}
              onPick={({ id, url, name, type, bytes }) =>
                props.onChange({ $stored: { id, url, name, type, bytes } })
              }
            />
          )
        }
      >
        {file && (
          <div className="bg-wash flex items-center gap-3 rounded-xl px-4 py-2">
            <FileText aria-hidden className="text-muted-foreground size-5 shrink-0" />
            <a
              href={file.url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 wrap-anywhere underline underline-offset-4"
            >
              {file.name}
            </a>
            <span className="text-muted-foreground text-sm">{formatBytes(file.bytes, locale)}</span>
            {!readOnly && (
              <Button variant="quiet" onClick={() => props.onChange(null)}>
                {t("fields.remove")}
              </Button>
            )}
          </div>
        )}
        {file && isRecording(file) && (
          <div className="mt-3">
            <Player key={file.id} file={file} label={file.name} />
          </div>
        )}
      </Drop>
    </Group>
  );
}
