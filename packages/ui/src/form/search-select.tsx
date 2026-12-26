import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectInput,
  SelectItem,
  SelectItemIndicator,
  SelectList,
  SelectTrigger,
  SelectValue,
  type ListItem,
} from "@ui-sdk/react/select";

import { useUi } from "../app/context.ts";
import type { Choice } from "./choice-field.tsx";

interface SearchSelectProps {
  /** Its name, where no field around it has a label. */
  label?: string | undefined;
  choices: readonly Choice[];
  value: string | null;
  onChange: (value: string) => void;
  /** What the closed list shows instead of the name. */
  textOf?: ((value: string) => string) | undefined;
  isRequired?: boolean;
  className?: string | undefined;
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .toLowerCase();

/** A name that begins with the text comes first, then one with a word that does, then any other. */
function rank({ label }: ListItem, typed: string) {
  const [name, wanted] = [plain(label), plain(typed.trim())];
  if (name.startsWith(wanted)) return 3;
  const at = name.indexOf(wanted);
  if (at < 0) return 0;
  return /[\s(-]/u.test(name[at - 1] ?? "") ? 2 : 1;
}

/** One of many that somebody knows by name, such as a country. The list opens with a search. */
export function SearchSelect({
  label,
  choices,
  value,
  onChange,
  textOf,
  isRequired = false,
  className,
}: SearchSelectProps) {
  const { texts } = useUi();
  return (
    <Select
      items={[...choices]}
      value={value}
      onValueChange={(chosen) => chosen && onChange(chosen)}
      placeholder={texts.form.choose}
      filter={rank}
      presentation="auto"
      announcement={texts.results}
    >
      <SelectTrigger aria-label={label} aria-required={isRequired} className={className}>
        <SelectValue>{value !== null && textOf ? textOf(value) : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-[min(var(--available-height),20rem)] min-w-[max(var(--anchor-width),16rem)]">
        <SelectInput aria-label={texts.pick.search} placeholder={texts.pick.search} />
        <SelectEmpty>{texts.pick.nothing}</SelectEmpty>
        <SelectList>
          {({ items }) =>
            items.map(
              (item) =>
                item instanceof Object &&
                "value" in item && (
                  <SelectItem key={String(item.value)} value={item.value} label={item.label}>
                    {item.label}
                    <SelectItemIndicator />
                  </SelectItem>
                ),
            )
          }
        </SelectList>
      </SelectContent>
    </Select>
  );
}
