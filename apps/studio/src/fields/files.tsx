import type { StoredImage } from "@repo/definition";
import clsx from "clsx";
import { FileText, ImagePlus, Trash2, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { formatBytes } from "../format/bytes.ts";
import { useClock } from "../shell/site.ts";
import { useFrame, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { Group } from "./group.tsx";
import { useUpload } from "./use-upload.ts";
import { readFile, readImage, readTranscript, readUpload } from "./values.ts";

interface DropProps {
  /** For the file picker of the device, such as "image/*". */
  accept: string;
  action: string;
  hint: string;
  icon: ReactNode;
  upload: Pick<ReturnType<typeof useUpload>, "share" | "error" | "send" | "stop">;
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
  const { share, error, send, stop } = upload;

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
            <Button variant="quiet" onClick={stop}>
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
  onChange: (image: StoredImage | null) => void;
}) {
  const { t } = useTranslation();
  const upload = useUpload({ image: true, types: null, maxMb: null }, (file) =>
    onChange({ id: file.id, url: file.url, width: file.width, height: file.height, alt: "" }),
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
            <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={() => onChange(null)}>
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
          onChange={({ target }) => onChange({ ...image, alt: target.value })}
        />
      )}
    </div>
  );
}

export function ImageField(props: EditProps<"image">) {
  const { readOnly } = useEditing();
  return (
    <Group {...useFrame(props)}>
      <Picture
        image={readImage(props.value)}
        readOnly={readOnly}
        onChange={(image) => props.onChange(image && { $image: { ...image } })}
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
      </Drop>
    </Group>
  );
}

/** Subtitles are read when they are saved, so the file goes along with the other values. */
export function TranscriptField(props: EditProps<"transcript">) {
  const { t } = useTranslation();
  const { readOnly, attach } = useEditing();
  const [name, setName] = useState("");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const transcript = readTranscript(props.value);
  const isWaiting = readUpload(props.value) !== undefined;
  return (
    <Group {...useFrame(props)}>
      {isWaiting && <p className="mb-2">{name}</p>}
      {transcript && (
        <p id={id} className="bg-wash mb-2 line-clamp-4 rounded-xl px-4 py-3">
          {transcript.plain}
        </p>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          <Button icon={<Upload aria-hidden />} onClick={() => input.current?.click()}>
            {t(transcript || isWaiting ? "files.otherFile" : "files.chooseSubtitles")}
          </Button>
          <p className="text-muted text-sm">{t("files.subtitlesHelp")}</p>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept=".vtt,.srt"
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          if (!file) return;
          setName(file.name);
          props.onChange({ $file: attach(file) });
        }}
      />
    </Group>
  );
}
