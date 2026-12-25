import { FileInput, FileInputDropzone, FileInputTrigger } from "@ui-sdk/react/file-input";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { Images, Upload as UploadIcon, X } from "lucide-react";
import { useState } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "../form/field.tsx";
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
  /** How many there can be. One if nothing is here. */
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
  const { value, onChange } = field;
  const [refused, setRefused] = useState<string>();
  const [isChoosing, setIsChoosing] = useState(false);
  const add = (media: readonly Medium[]) => {
    const known = new Set(value.map(({ id }) => id));
    const all = [...value, ...media.filter(({ id }) => !known.has(id))];
    onChange(all.slice(-max));
  };
  const uploads = useUploads(upload, (medium) => add([medium]));
  const isPictures = value.every(({ kind }) => kind === "image");

  return (
    <>
      <Field {...frameOf(field)} error={field.error ?? refused}>
        {value.length > 0 && (
          <SortableList
            label={field.label}
            items={value}
            valueOf={({ id }) => id}
            labelOf={({ name }) => name}
            onOrder={onChange}
            isGrid={isPictures && max > 1}
          >
            {(medium) => (
              <Stored
                medium={medium}
                onRemove={() => onChange(value.filter(({ id }) => id !== medium.id))}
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
          onValueChange={(files) => {
            setRefused(undefined);
            uploads.start(files);
          }}
          onReject={(rejected) =>
            setRefused(rejected.map(({ file }) => texts.media.refused(file.name)).join(" "))
          }
          announcement={({ added }) => (added.length ? texts.media.added(added.length) : null)}
        >
          <FileInputDropzone className="flex flex-wrap items-center gap-2">
            <FileInputTrigger>
              <UploadIcon aria-hidden />
              {texts.media.choose}
            </FileInputTrigger>
            {library && (
              <Button
                label={texts.media.library}
                icon={<Images aria-hidden />}
                onAction={() => setIsChoosing(true)}
              />
            )}
            <span className="text-muted-foreground pointer-coarse:hidden">{texts.media.drop}</span>
          </FileInputDropzone>
        </FileInput>
      </Field>
      {library && (
        <MediaPicker
          isOpen={isChoosing}
          onOpenChange={setIsChoosing}
          search={library}
          isMultiple={max > 1}
          onPick={add}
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

/** A form doesn't send while a file is on its way, because it would go without it. */
function Running({ upload: { file, progress, error }, onRetry, onRemove }: RunningProps) {
  const { texts, explain } = useUi();
  return (
    <div data-unreadable className="border-border flex items-center gap-3 border p-2">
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
