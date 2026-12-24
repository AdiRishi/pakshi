import { Copy } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { capitalize } from "../format.ts";
import { useLanguageName } from "../i18n/index.ts";
import { Thumbnail } from "../images/photo.tsx";
import { copyInput, isBlank, type Input } from "./inputs.ts";
import { usePlainText } from "./plain-text.ts";
import { useScope, type Amend } from "./scope.ts";

export function useProblem(path: string) {
  const { t } = useTranslation();
  const { area, problems } = useScope();
  const problem = problems.get(path);
  return problem && t(`${area}.problem.${problem}`);
}

interface ClusterProps {
  label: string;
  tag: string | undefined;
  path: string;
  children: (labelId: string) => ReactNode;
}

/** Labels a field that is made of several controls, which a label element can't describe. */
export function Cluster({ label, tag, path, children }: ClusterProps) {
  const id = useId();
  const error = useProblem(path);
  return (
    <fieldset
      aria-labelledby={id}
      aria-describedby={error ? `${id}-error` : undefined}
      className="grid min-w-0 grid-cols-1 gap-1.5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span id={id} className="font-medium">
          {label}
        </span>
        {tag && <span className="text-muted">{tag}</span>}
      </div>
      {children(id)}
      {error && (
        <p
          id={`${id}-error`}
          tabIndex={-1}
          data-problem
          className="text-danger text-pretty outline-none"
        >
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Shows a translator the text they are translating, right where they type. */
export function SourceText({
  original,
  input,
  onChange,
}: {
  original: Input;
  input: Input;
  onChange: (amend: Amend) => void;
}) {
  const { t } = useTranslation();
  const { source, readOnly } = useScope();
  const languageName = useLanguageName();
  const text = usePlainText()(original);
  const image = original.type === "media" && original.value;
  if (!source || !(text || image)) return null;
  const language = languageName(source.locale);
  return (
    <div className="bg-mist flex items-start gap-3 rounded-lg py-2 pr-2 pl-3">
      <div className="min-w-0 flex-1">
        <span className="text-muted text-xs">{capitalize(language)}</span>
        {image && <Thumbnail id={image} className="mt-1 size-16" />}
        <p
          lang={source.locale}
          dir="auto"
          className="max-h-32 overflow-y-auto wrap-anywhere whitespace-pre-line"
        >
          {text}
        </p>
      </div>
      {!readOnly && isBlank(input) && (
        <button
          type="button"
          onClick={() => onChange(() => copyInput(original))}
          className="text-mint-ink hover:bg-ink/6 flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 font-medium"
        >
          <Copy aria-hidden className="size-3.5" />
          {t("content.copySource")}
        </button>
      )}
    </div>
  );
}
