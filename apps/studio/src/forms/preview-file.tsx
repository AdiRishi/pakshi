import type { TFunction } from "i18next";
import { Paperclip, X } from "lucide-react";
import { useId, useRef } from "react";

import { Button, IconButton } from "../components/button.tsx";
import { formatBytes } from "../format.ts";
import { describeFiles } from "./controls.ts";
import type { FileQuestion } from "./files.ts";

interface PreviewFileProps {
  t: TFunction;
  locale: string;
  question: FileQuestion;
  label: string;
  tag: string | undefined;
  file: File | undefined;
  error: string | undefined;
  onChange: (file: File | undefined) => void;
}

/** Checks the file in the browser. The preview never uploads it. */
export function PreviewFile({
  t,
  locale,
  question,
  label,
  tag,
  file,
  error,
  onChange,
}: PreviewFileProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const { help } = question;
  const described = [`${id}-file`, help && `${id}-help`, error && `${id}-error`];
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span id={`${id}-label`} className="font-medium">
          {label}
        </span>
        {tag && <span className="text-muted">{tag}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} className="text-muted text-pretty">
          {help}
        </p>
      )}
      <div
        className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg p-3 ring-inset ${
          error ? "ring-danger ring-2" : "ring-control ring-1"
        }`}
      >
        <Paperclip aria-hidden className="text-muted size-4 shrink-0" />
        <div id={`${id}-file`} className="min-w-0 flex-1 basis-36">
          {file && <p className="font-medium wrap-anywhere">{file.name}</p>}
          <p className="text-muted text-pretty">
            {file ? formatBytes(file.size, locale) : describeFiles(t, question, locale)}
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            ref={choose}
            id={`${id}-choose`}
            aria-labelledby={`${id}-label ${id}-choose`}
            aria-describedby={described.filter(Boolean).join(" ")}
            data-invalid={error ? true : undefined}
            onClick={() => input.current?.click()}
          >
            {t(file ? "forms.preview.replaceFile" : "forms.preview.chooseFile")}
          </Button>
          {file && (
            <IconButton
              label={t("forms.preview.removeFile", { file: file.name })}
              onClick={() => {
                onChange(undefined);
                choose.current?.focus();
              }}
            >
              <X aria-hidden />
            </IconButton>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        name={question.id}
        accept={question.accept.join()}
        onChange={({ target }) => {
          const [chosen] = target.files ?? [];
          // Choosing the same file again must count as a change.
          target.value = "";
          if (chosen) onChange(chosen);
        }}
      />
      <p id={`${id}-error`} aria-live="polite" className="text-danger text-pretty empty:hidden">
        {error}
      </p>
    </div>
  );
}
