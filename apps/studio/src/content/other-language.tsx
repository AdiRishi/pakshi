import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Copy } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import type { Titles } from "../fields/describe.ts";
import { Show } from "../fields/show.tsx";
import { isBlank } from "../fields/values.ts";
import { useSiteLanguageName } from "../shell/site.ts";

interface OtherLanguageProps {
  language: string;
  field: FieldDefinition;
  value: Json | undefined;
  titles: Titles;
  onCopy: (value: Json) => void;
  children: ReactNode;
}

/** A field with the same text in another language, for whoever translates it. */
export function OtherLanguage({
  language,
  field,
  value,
  titles,
  onCopy,
  children,
}: OtherLanguageProps) {
  const { t } = useTranslation();
  const nameOf = useSiteLanguageName();
  return (
    <div className="bg-wash -mx-3 grid gap-4 rounded-xl p-3 sm:grid-cols-2">
      <div lang={language} dir="auto" className="max-h-96 min-w-0 overflow-y-auto">
        <p lang="" className="text-muted-foreground mb-1.5 text-sm">
          {nameOf(language)}
        </p>
        <Show field={field} value={value} titles={titles} />
        {!isBlank(value) && field.kind !== "slug" && value !== undefined && (
          <div className="mt-2 -ml-3">
            <Button variant="quiet" icon={<Copy aria-hidden />} onClick={() => onCopy(value)}>
              {t("languages.copy")}
            </Button>
          </div>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
