import { hiddenFields, type Fields } from "@repo/definition";
import { ActionMenu } from "@repo/ui";
import { ListTree } from "lucide-react";

import type { Values } from "../fields/values.ts";
import { inLanguages, useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { fieldTargets } from "./preview-target.ts";

const words = inLanguages({
  en: { choose: "Go to field" },
  fr: { choose: "Aller au champ" },
});

interface FieldPickerProps {
  fields: Fields;
  values: Values;
  showIf?: Collection["showIf"];
  onChoose: (path: string) => void;
}

export function FieldPicker({ fields, values, showIf = {}, onChoose }: FieldPickerProps) {
  const text = useWords(words);
  const hidden = hiddenFields(fields, showIf, (name) => values[name]);
  const choices = fieldTargets(fields, values)
    .filter(({ keys }) => !hidden.has(keys[0] ?? ""))
    .map(({ path, label }) => ({ label, onAction: () => onChoose(path) }));
  return (
    <ActionMenu label={text.choose} groups={[choices]}>
      <ListTree aria-hidden />
      <span className="@max-2xl:hidden">{text.choose}</span>
    </ActionMenu>
  );
}
