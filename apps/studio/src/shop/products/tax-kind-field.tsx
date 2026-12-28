import { SelectField } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useOwn, type EditProps } from "../../fields/edit.tsx";
import { readText } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./variant-words.ts";

/** The kinds of goods that Settings, Tax has a rate for. A product with any other can't be published. */
export function TaxKindField({ value, onChange, ...props }: EditProps<"text">) {
  const text = useWords(words);
  const { data: kinds = [] } = useQuery(ask("taxes.kinds", {}));
  const chosen = readText(value) ?? null;
  const known = kinds.map(({ kind, title }) => ({ value: kind, label: title }));
  const isGone = chosen !== null && !kinds.some(({ kind }) => kind === chosen);
  return (
    <div data-field={props.path}>
      <SelectField
        {...useOwn(props)}
        none={text.usualTax}
        choices={isGone ? [...known, { value: chosen, label: chosen }] : known}
        value={chosen}
        onChange={onChange}
      />
    </div>
  );
}
