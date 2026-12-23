import clsx from "clsx";
import { X } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button, IconButton, Spinner } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { controlClass } from "../components/field.tsx";
import { ChooseFiles } from "./choose-files.tsx";
import { FolderField } from "./folder-field.tsx";
import { cleanFolder } from "./folders.ts";
import { isRefusal, type UploadItem, type Uploads } from "./use-uploads.ts";

interface UploadDialogProps {
  uploads: Uploads;
  /** The folder on screen, where a new image most likely belongs. */
  initialFolder: string;
}

export function UploadDialog({ uploads, initialFolder }: UploadDialogProps) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState(initialFolder);
  const { items, progress } = uploads;
  const preparing = items.some(({ preparation }) => !preparation);
  const ready = items.filter(({ preparation }) => preparation?.status === "ready").length;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    uploads.upload(cleanFolder(folder)).catch(reportError);
  }

  return (
    <Dialog
      open
      modal="form"
      size="large"
      onClose={uploads.cancel}
      title={t("images.upload")}
      description={t("images.uploadHelp")}
    >
      <form onSubmit={submit} className="mt-5">
        <div className="grid grid-cols-1 gap-5">
          <FolderField value={folder} disabled={progress !== undefined} onChange={setFolder} />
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
              onFiles={(files) => uploads.add(files)}
            >
              {t("images.addMore")}
            </ChooseFiles>
          </div>
          <Button onClick={uploads.cancel}>{t("common.cancel")}</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={preparing || !ready}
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
  const { key, name, alt, preparation, failure } = item;
  const problem =
    preparation?.status === "rejected"
      ? t(`images.rejected.${preparation.reason}`)
      : failure && (isRefusal(failure) ? t("images.refused") : describeError(t, failure));
  return (
    <li className="flex items-start gap-3 py-3 sm:gap-4">
      <span className="bg-mist text-muted grid size-16 shrink-0 place-items-center overflow-hidden rounded-md">
        {preparation?.status === "ready" ? (
          <img
            src={preparation.preview}
            alt=""
            className={clsx("size-full object-contain", sending && "animate-pulse")}
          />
        ) : (
          !preparation && <Spinner />
        )}
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <label htmlFor={key} className="truncate font-medium">
          {name}
          {preparation?.status !== "rejected" && (
            <span className="sr-only">, {t("images.alt")}</span>
          )}
        </label>
        {preparation?.status !== "rejected" && (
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
