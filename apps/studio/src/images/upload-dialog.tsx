import { StaffError } from "@pakshi/staff";
import clsx from "clsx";
import { X } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { can, describeError } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { controlClass } from "../components/field.tsx";
import { formatBytes } from "../format.ts";
import { useSession } from "../session.ts";
import { ChooseFiles } from "./choose-files.tsx";
import { FolderField } from "./folder-field.tsx";
import { cleanFolder } from "./folders.ts";
import { FileIcon } from "./photo.tsx";
import { isFinal, type UploadItem, type Uploads } from "./use-uploads.ts";

interface UploadDialogProps {
  uploads: Uploads;
  /** The folder on screen, where a new file most likely belongs. */
  initialFolder: string;
}

export function UploadDialog({ uploads, initialFolder }: UploadDialogProps) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState(initialFolder);
  const { items, progress, wanted } = uploads;
  const mayHide = can(useSession(), "media.private");
  /** A field decides for its files. In the library, the person who uploads them does. */
  const [isPrivate, setPrivate] = useState(wanted.private ?? false);
  const ready = items.filter((item) => !isFinal(item)).length;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    uploads.upload(cleanFolder(folder), isPrivate).catch(reportError);
  }

  return (
    <Dialog
      open
      modal="form"
      size="large"
      onClose={uploads.cancel}
      title={t("images.upload")}
      description={items.some(({ preview }) => preview) ? t("images.uploadHelp") : undefined}
    >
      <form onSubmit={submit} className="mt-5">
        <div className="grid grid-cols-1 gap-5">
          <FolderField value={folder} disabled={progress !== undefined} onChange={setFolder} />
          {wanted.private ? (
            <p className="text-pretty">{t("images.privateHelp")}</p>
          ) : (
            wanted.private === undefined &&
            mayHide && (
              <Checkbox
                label={t("images.private")}
                help={t("images.privateHelp")}
                checked={isPrivate}
                disabled={progress !== undefined}
                onChange={setPrivate}
              />
            )
          )}
          <ul
            aria-label={t("images.waiting")}
            className="divide-line border-line max-h-[45dvh] divide-y overflow-y-auto overscroll-contain border-y"
          >
            {items.map((item) => (
              <Row
                key={item.key}
                item={item}
                sending={progress?.key === item.key}
                locked={progress !== undefined}
                onDescribe={(alt) => uploads.describe(item.key, alt)}
                onRemove={() => uploads.remove(item.key)}
              />
            ))}
          </ul>
        </div>
        <DialogActions>
          <div className="grid sm:mr-auto">
            <ChooseFiles
              variant="quiet"
              disabled={progress !== undefined}
              accept={wanted.accept}
              onFiles={(files) => uploads.add(files)}
            >
              {t("images.addMore")}
            </ChooseFiles>
          </div>
          <Button onClick={uploads.cancel}>{t("common.cancel")}</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!ready}
            pending={progress !== undefined}
          >
            {progress
              ? t("images.uploading", progress)
              : ready
                ? t("images.uploadCount", { count: ready })
                : t("images.uploadAction")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface RowProps {
  item: UploadItem;
  sending: boolean;
  locked: boolean;
  onDescribe: (alt: string) => void;
  onRemove: () => void;
}

function Row({ item, sending, locked, onDescribe, onRemove }: RowProps) {
  const { t } = useTranslation();
  const { locale } = useClock();
  const { key, file, preview, alt, refusal, failure } = item;
  const { name } = file;
  /** Only an image needs words for people who can't see it. */
  const editable = !isFinal(item) && preview !== undefined;
  const failed =
    preview && failure instanceof StaffError && failure.status >= 500
      ? t("images.failed")
      : failure && describeError(t, failure);
  const problem = refusal ? t(`images.refused.${refusal}`) : failed;
  return (
    <li className="flex items-start gap-3 py-3 sm:gap-4">
      <span className="bg-mist text-muted grid size-16 shrink-0 place-items-center overflow-hidden rounded-md">
        {preview ? (
          <img
            src={preview}
            alt=""
            className={clsx("size-full object-contain", sending && "animate-pulse")}
          />
        ) : (
          <FileIcon type={file.type} className={clsx("size-7", sending && "animate-pulse")} />
        )}
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <label htmlFor={editable ? key : undefined} className="truncate font-medium">
          {name}
          {editable && <span className="sr-only">, {t("images.alt")}</span>}
        </label>
        {preview === undefined && (
          <p className="text-muted tabular-nums">{formatBytes(file.size, locale)}</p>
        )}
        {editable && (
          <input
            id={key}
            value={alt}
            disabled={locked}
            maxLength={2000}
            autoComplete="off"
            placeholder={t("images.altPlaceholder")}
            aria-describedby={problem ? `${key}-problem` : undefined}
            onChange={({ target }) => onDescribe(target.value)}
            className={controlClass}
          />
        )}
        {problem && (
          <p id={`${key}-problem`} role="alert" className="text-danger text-pretty">
            {problem}
          </p>
        )}
      </div>
      <IconButton label={t("images.remove", { name })} disabled={locked} onClick={onRemove}>
        <X aria-hidden />
      </IconButton>
    </li>
  );
}
