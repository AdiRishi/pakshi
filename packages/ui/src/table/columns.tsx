import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { Columns3 } from "lucide-react";

import { useUi } from "../app/context.ts";
import { SortableList } from "../lists/sortable-list.tsx";

interface ColumnsProps {
  all: readonly { readonly name: string; readonly label: string }[];
  shown: readonly string[];
  onChange: (shown: string[]) => void;
}

/** Which columns show, and in which order. */
export function Columns({ all, shown, onChange }: ColumnsProps) {
  const { texts } = useUi();
  const visible = shown.flatMap((name) => all.find((column) => column.name === name) ?? []);
  const hidden = all.filter(({ name }) => !shown.includes(name));
  const check = ({ name, label }: ColumnsProps["all"][number]) => (
    <label data-slot="label">
      <Checkbox
        checked={shown.includes(name)}
        onCheckedChange={(isShown) =>
          onChange(isShown ? [...shown, name] : shown.filter((one) => one !== name))
        }
      >
        <CheckboxIndicator />
      </Checkbox>
      {label}
    </label>
  );
  return (
    <Popover presentation="auto">
      <PopoverTrigger data-variant="quiet" aria-label={texts.table.columns}>
        <Columns3 aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <PopoverTitle>{texts.table.columns}</PopoverTitle>
        <SortableList
          label={texts.table.columns}
          items={visible}
          valueOf={({ name }) => name}
          labelOf={({ label }) => label}
          onOrder={(columns) => onChange(columns.map(({ name }) => name))}
        >
          {check}
        </SortableList>
        {hidden.length > 0 && (
          <section aria-label={texts.table.hiddenColumns} className="grid gap-1">
            <h3 className="text-muted-foreground text-xs font-normal">
              {texts.table.hiddenColumns}
            </h3>
            <ul className="m-0 grid list-none gap-2 p-0">
              {hidden.map((column) => (
                <li key={column.name}>{check(column)}</li>
              ))}
            </ul>
          </section>
        )}
      </PopoverContent>
    </Popover>
  );
}
