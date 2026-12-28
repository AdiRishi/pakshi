import { hiddenFields, type Fields } from "@repo/definition";
import { SelectField } from "@repo/ui";

import type { Values } from "../fields/values.ts";
import { inLanguages, useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { targetsIn } from "./pressed.ts";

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
  const choices = targetsIn(fields, values)
    .filter(({ keys }) => !hidden.has(keys[0] ?? ""))
    .map(({ path, label }) => ({ value: path, label }));
  if (!choices.length) return null;
  return (
    <SelectField
      label={text.choose}
      value={null}
      choices={choices}
      onChange={(path) => {
        if (path) onChoose(path);
      }}
    />
  );
}
