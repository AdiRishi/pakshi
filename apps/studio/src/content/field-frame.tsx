import type { Field as FieldDefinition } from "@pakshi/staff";
import { limitsOf } from "@repo/fields/site";
import { Copy } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { capitalize } from "../format.ts";
import { useLanguageName } from "../i18n/index.ts";
import { Thumbnail } from "../images/photo.tsx";
import { copyInput, decode, isBlank, type Input, type Problem } from "./inputs.ts";
import { usePlainText } from "./plain-text.ts";
import { useScope, type Amend } from "./scope.ts";

/** Explains a problem. A broken limit needs the field, which says what the limit is. */
export function useProblemText() {
  const { t } = useTranslation();
  const plainText = usePlainText();
  return (area: "content" | "records", problem: Problem, field?: FieldDefinition) => {
    switch (problem) {
      case "min":
      case "max":
      case "minLength":
      case "maxLength": {
        const limit = field && limitsOf(field)[problem];
        // The site can have a newer limit than the form that is open.
        if (!field || limit === undefined) return t(`${area}.problem.invalid`);
        if (problem === "minLength" || problem === "maxLength")
          return t(`limit.${problem}`, { count: Number(limit) });
        const [input] = Object.values(decode({ limit: field }, { limit }));
        const isTime = field.type === "date" || field.type === "datetime";
        return t(isTime ? `limit.${problem}Time` : `limit.${problem}`, {
          limit: input && plainText(input),
        });
      }
      default:
        return t(`${area}.problem.${problem}`);
    }
  };
}

export function useProblem(path: string, field?: FieldDefinition) {
  const { area, problems } = useScope();
  const explain = useProblemText();
  const problem = problems.get(path);
  return problem && explain(area, problem, field);
}

interface ClusterProps {
  label: string;
  tag: string | undefined;
  help: string | undefined;
  path: string;
  children: (labelId: string) => ReactNode;
}

/** Labels a field that is made of several controls, which a label element can't describe. */
export function Cluster({ label, tag, help, path, children }: ClusterProps) {
  const id = useId();
  const error = useProblem(path);
  return (
    <fieldset
      aria-labelledby={id}
      aria-describedby={error ? `${id}-error` : help && `${id}-help`}
      className="grid min-w-0 grid-cols-1 gap-1.5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span id={id} className="font-medium">
          {label}
        </span>
        {tag && <span className="text-muted">{tag}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} className="text-muted text-pretty">
          {help}
        </p>
      )}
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
