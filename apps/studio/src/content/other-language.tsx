import { labelOf, type FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Button, toast } from "@repo/ui";
import { Copy } from "lucide-react";

import { type Titles } from "../fields/describe.ts";
import { Show } from "../fields/show.tsx";
import { hidesAmounts, isBlank } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { useSiteLanguageName } from "../shell/site.ts";
import { words } from "./editor-words.ts";

interface OtherLanguageProps {
  language: string;
  name: string;
  field: FieldDefinition;
  value: Json | undefined;
  titles: Titles;
  onCopy: (value: Json) => void;
}

/** What a field says in another language, for whoever translates it. */
export function OtherLanguage({
  language,
  name,
  field,
  value,
  titles,
  onCopy,
}: OtherLanguageProps) {
  const text = useWords(words);
  const languageName = useSiteLanguageName();
  if (isBlank(value) || value === undefined)
    return <p className="text-muted-foreground">{text.nothingIn(languageName(language))}</p>;
  return (
    <div className="border-border flex items-start justify-between gap-3 border-s-2 ps-3">
      <div lang={language} dir="auto" className="max-h-72 min-w-0 overflow-y-auto">
        <Show field={field} value={value} titles={titles} />
      </div>
      {field.kind !== "slug" && (
        <Button
          variant="quiet"
          isIconOnly
          label={`${text.copyOver}: ${labelOf(name, field)}`}
          icon={<Copy aria-hidden />}
          onAction={() => {
            onCopy(value);
            if (hidesAmounts(value)) toast(text.copiedUnseen);
          }}
        />
      )}
    </div>
  );
}
