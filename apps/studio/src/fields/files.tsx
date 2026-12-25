import type { Json, StoredImage } from "@repo/definition";
import clsx from "clsx";
import { FileText, ImagePlus, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { formatBytes } from "../format/bytes.ts";
import { useClock } from "../shell/site.ts";
import { useFrame, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { Group } from "./group.tsx";
import { isRecording, Player } from "./player.tsx";
import { useUpload } from "./use-upload.ts";
import { readFile, readImage, readTranscript } from "./values.ts";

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
}

/** A place to drop a file on, or to choose one. */
export function Drop({ accept, action, hint, icon, upload, children, remove }: DropProps) {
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
            {children ? remove : <p className="text-muted text-sm">{hint}</p>}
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

/** A picture with the words that stand in for it. */
export function Picture({
  image,
  readOnly,
  onChange,
}: {
  image: StoredImage | undefined;
  readOnly: boolean;
  /** Gets how to make the picture from the one that is there by then. */
  onChange: (change: (now: StoredImage | undefined) => StoredImage | null) => void;
}) {
  const { t } = useTranslation();
  const upload = useUpload({ image: true, types: null, maxMb: null }, (file) =>
    onChange(() => ({
      id: file.id,
      url: file.url,
      width: file.width,
      height: file.height,
      alt: "",
    })),
  );
  if (!image && readOnly) return <p className="text-muted">{t("fields.nothing")}</p>;
  return (
    <div className="grid gap-4">
      {!readOnly || image ? (
        <Drop
          accept="image/*"
          action={t(image ? "files.otherPicture" : "files.choosePicture")}
          hint={t("files.dropPicture")}
          icon={<ImagePlus aria-hidden />}
          upload={upload}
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
          tag={image.alt ? undefined : t("files.altMissing")}
          help={t("files.altHelp")}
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

export function ImageField(props: EditProps<"image">) {
  const { readOnly } = useEditing();
  return (
    <Group {...useFrame(props)}>
      <Picture
        image={readImage(props.value)}
        readOnly={readOnly}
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
      >
        {file && (
          <div className="bg-wash flex items-center gap-3 rounded-xl px-4 py-2">
            <FileText aria-hidden className="text-muted size-5 shrink-0" />
            <a
              href={file.url}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 wrap-anywhere underline underline-offset-4"
            >
              {file.name}
            </a>
            <span className="text-muted text-sm">{formatBytes(file.bytes, locale)}</span>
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

/** The Runtime reads the words out of the file when it is saved. */
export function TranscriptField(props: EditProps<"transcript">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const transcript = readTranscript(props.value);
  const file = readFile(props.value);
  const upload = useUpload(
    { image: false, types: null, maxMb: 5 },
    ({ id, url, name, type, bytes }) => props.onChange({ $stored: { id, url, name, type, bytes } }),
  );
  const shown = transcript ? transcript.plain : file?.name;
  const words = shown !== undefined && (
    <p className="bg-wash line-clamp-4 rounded-xl px-4 py-3">{shown}</p>
  );
  return (
    <Group {...useFrame(props)}>
      {readOnly ? (
        words
      ) : (
        <Drop
          accept=".vtt,.srt"
          action={t(words ? "files.otherFile" : "files.chooseSubtitles")}
          hint={t("files.subtitlesHelp")}
          icon={<Upload aria-hidden />}
          upload={upload}
        >
          {words}
        </Drop>
      )}
    </Group>
  );
}
