import { FileInput, FileInputDropzone, FileInputTrigger } from "@ui-sdk/react/file-input";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { Images, Upload as UploadIcon, X } from "lucide-react";
import { use, useLayoutEffect, useState } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { useLatest } from "../app/use-latest.ts";
import { Field, frameOf, type FieldProps } from "../form/field.tsx";
import { ReceivingContext } from "../form/unreadable.tsx";
import { SortableList } from "../lists/sortable-list.tsx";
import { MediaPicker } from "./media-picker.tsx";
import type { Medium, SearchMedia, Upload } from "./medium.ts";
import { Thumbnail } from "./thumbnail.tsx";
import { useUploads, type RunningUpload } from "./use-uploads.ts";

interface MediaFieldProps extends FieldProps<readonly Medium[]> {
  upload: Upload;
  /** Lets somebody choose from what is already stored. */
  library?: SearchMedia;
  /** Such as "image/*" or ".pdf". */
  accept?: string;
  /** In bytes. */
  maxSize?: number;
  /** How many there can be, or `Infinity`. One if nothing is here. */
  max?: number;
}

/** Files that somebody drops, chooses or pastes, in an order that they choose. */
export function MediaField({
  upload,
  library,
  accept,
  maxSize,
  max = 1,
  ...field
}: MediaFieldProps) {
  const { texts } = useUi();
  const { value, onChange, onTakeTheirs } = field;
  // Files are stored at the same time, and two can be done before this is drawn again.
  const latest = useLatest(value);
  const [refused, setRefused] = useState<string>();
  const [isChoosing, setIsChoosing] = useState(false);
  const change = (next: readonly Medium[]) => {
    latest.write(next);
    onChange(next);
  };
  const add = (media: readonly Medium[]) => {
    const known = new Set(latest.read().map(({ id }) => id));
    const isNew = media.filter(({ id }) => !known.has(id));
    // A new one takes the place of the only one. Nothing else is ever thrown out.
    change(max === 1 ? (isNew.length ? isNew : latest.read()) : [...latest.read(), ...isNew]);
  };
  const uploads = useUploads(upload, (medium) => add([medium]));
  const receive = use(ReceivingContext);
  const { cancelAll } = uploads;
  const isReceiving = uploads.running.some(({ error }) => !error);
  // Before the browser draws, so that nobody can press the button of the form in between.
  useLayoutEffect(
    () => (isReceiving ? receive?.(cancelAll) : undefined),
    [isReceiving, receive, cancelAll],
  );
  const room = max === 1 ? 1 : Math.max(0, max - value.length - uploads.running.length);
  const isPictures = value.every(({ kind }) => kind === "image");

  function cancelReplacement() {
    if (max === 1) cancelAll();
  }

  function takeTheirs() {
    cancelReplacement();
    onTakeTheirs?.();
  }

  return (
    <>
      <Field
        {...frameOf(field)}
        error={field.error ?? refused}
        onTakeTheirs={onTakeTheirs && takeTheirs}
      >
        {value.length > 0 && (
          <SortableList
            label={field.label}
            items={value}
            valueOf={({ id }) => id}
            labelOf={({ name }) => name}
            onOrder={change}
            isGrid={isPictures && max > 1}
          >
            {(medium) => (
              <Stored
                medium={medium}
                onRemove={() => {
                  cancelReplacement();
                  change(latest.read().filter(({ id }) => id !== medium.id));
                }}
              />
            )}
          </SortableList>
        )}
        {uploads.running.map((running) => (
          <Running
            key={running.id}
            upload={running}
            onRetry={() => uploads.retry(running)}
            onRemove={() => uploads.remove(running.id)}
          />
        ))}
        <FileInput
          // The files go on their way at once, so the control itself never holds one.
          value={[]}
          multiple={max > 1}
          accept={accept}
          maxSize={maxSize}
          maxFiles={max > 1 && Number.isFinite(room) ? room : undefined}
          onValueChange={(files) => {
            setRefused(undefined);
            cancelReplacement();
            uploads.start(files);
          }}
          onReject={(rejected) => {
            const isTooMany = ({ reasons }: (typeof rejected)[number]) =>
              reasons.includes("too-many-files");
            const tooMany = rejected.filter(isTooMany).map(({ file }) => file.name);
            const wrong = rejected.filter((one) => !isTooMany(one)).map(({ file }) => file.name);
            setRefused(
              [
                tooMany.length > 0 && texts.media.full(tooMany, max),
                wrong.length > 0 && texts.media.refused(wrong),
              ]
                .filter(Boolean)
                .join(" "),
            );
          }}
          announcement={({ added }) => (added.length ? texts.media.added(added.length) : null)}
        >
          <FileInputDropzone className="flex flex-wrap items-center gap-2">
            <FileInputTrigger>
              <UploadIcon aria-hidden />
              {max > 1 ? texts.media.choose : texts.media.chooseOne}
            </FileInputTrigger>
            {library && (
              <Button
                label={texts.media.library}
                icon={<Images aria-hidden />}
                isDisabled={room === 0}
                onAction={() => setIsChoosing(true)}
              />
            )}
            <span className="text-muted-foreground pointer-coarse:hidden">
              {max > 1 ? texts.media.drop : texts.media.dropOne}
            </span>
            {max > 1 && Number.isFinite(max) && (
              <span className="text-muted-foreground">{texts.media.atMost(max)}</span>
            )}
          </FileInputDropzone>
        </FileInput>
      </Field>
      {library && (
        <MediaPicker
          isOpen={isChoosing}
          onOpenChange={setIsChoosing}
          search={library}
          room={room}
          onPick={(media) => {
            cancelReplacement();
            add(media);
          }}
        />
      )}
    </>
  );
}

function Stored({ medium, onRemove }: { medium: Medium; onRemove: () => void }) {
  const { texts } = useUi();
  const remove = (
    <Button
      variant="quiet"
      isIconOnly
      label={texts.media.remove(medium.name)}
      icon={<X aria-hidden />}
      onAction={onRemove}
    />
  );
  return (
    <div className="flex items-center gap-2 in-[ul.grid]:block">
      <span className="w-10 shrink-0 in-[ul.grid]:block in-[ul.grid]:w-full">
        <Thumbnail medium={medium} />
      </span>
      <span className="min-w-0 flex-1 truncate in-[ul.grid]:sr-only">{medium.name}</span>
      <span className="in-[ul.grid]:bg-background in-[ul.grid]:absolute in-[ul.grid]:end-0 in-[ul.grid]:top-0">
        {remove}
      </span>
    </div>
  );
}

interface RunningProps {
  upload: RunningUpload;
  onRetry: () => void;
  onRemove: () => void;
}

/**
 * A form doesn't send while a file is on its way, because it would go without it. One that was
 * refused says why, and keeps none of the others back.
 */
function Running({ upload: { file, progress, error }, onRetry, onRemove }: RunningProps) {
  const { texts, explain } = useUi();
  return (
    <div
      data-unreadable={!error || undefined}
      className="border-border flex items-center gap-3 border p-2"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate">{file.name}</p>
        {error ? (
          <p role="alert" className="text-destructive">
            {explain(error)}
          </p>
        ) : (
          <Progress
            value={Math.round(progress * 100)}
            aria-label={texts.media.uploading(file.name)}
            className="mt-1.5"
          >
            <ProgressTrack className="h-1">
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        )}
      </div>
      {error && <Button label={texts.tryAgain} onAction={onRetry} />}
      <Button
        variant="quiet"
        isIconOnly
        label={texts.media.remove(file.name)}
        icon={<X aria-hidden />}
        onAction={onRemove}
      />
    </div>
  );
}
