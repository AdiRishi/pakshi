import { useId, useRef } from "react";

import { type Attachment, type FileQuestion, describeSize, describeTypes } from "../files";
import type { Locale } from "../locale";
import { describeProblem, messages } from "../messages";

interface FileFieldProps {
  question: FileQuestion;
  attachment: Attachment | undefined;
  problem: string | undefined;
  onChange: (file: File | undefined) => void;
  locale: Locale;
  /** Set when the question isn't written in the page's language. */
  lang: string | undefined;
}

export function FileField({
  question,
  attachment,
  problem,
  onChange,
  locale,
  lang,
}: FileFieldProps) {
  const t = messages[locale];
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const { label, help, required, accept, maxBytes } = question;
  const describedBy = [problem && `${id}-problem`, `${id}-file`, help && `${id}-help`]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span id={`${id}-label`} lang={lang} className="font-bold">
          {label}
        </span>
        {!required && <span className="text-sm text-slate-600">{t.optional}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} lang={lang} className="text-slate-600">
          {help}
        </p>
      )}
      <div className="file-box" data-invalid={problem ? true : undefined}>
        <div id={`${id}-file`} className="min-w-0 flex-1 basis-40">
          {attachment ? (
            <>
              <p className="font-medium">{attachment.filename}</p>
              <p className="text-sm text-slate-600">{describeSize(attachment.file.size, locale)}</p>
            </>
          ) : (
            <p className="text-slate-600">
              {t.fileLimits(describeTypes(question, locale), describeSize(maxBytes, locale))}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-x-5">
          <button
            ref={choose}
            id={`${id}-choose`}
            type="button"
            className="link py-1 font-medium"
            aria-labelledby={`${id}-choose ${id}-label`}
            aria-describedby={describedBy}
            data-invalid={problem ? true : undefined}
            onClick={() => input.current?.click()}
          >
            {attachment ? t.replaceFile : t.chooseFile}
          </button>
          {attachment && (
            <button
              type="button"
              className="link py-1 font-medium"
              onClick={() => {
                onChange(undefined);
                choose.current?.focus();
              }}
            >
              {t.removeFile} <span className="sr-only">{attachment.filename}</span>
            </button>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        name={question.id}
        accept={accept.join()}
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          // The visitor can correct a file and choose it again under the same name.
          target.value = "";
          if (file) onChange(file);
        }}
      />
      <p id={`${id}-problem`} aria-live="polite" className="font-medium text-red-800 empty:hidden">
        {problem && describeProblem(problem, question, locale)}
      </p>
    </div>
  );
}
