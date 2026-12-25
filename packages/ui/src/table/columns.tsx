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
  const hidden = all.filter(({ name }) => !shown.includes(name));
  const inOrder = [
    ...shown.flatMap((name) => all.find((column) => column.name === name) ?? []),
    ...hidden,
  ];
  return (
    <Popover presentation="auto">
      <PopoverTrigger data-variant="quiet" aria-label={texts.table.columns}>
        <Columns3 aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <PopoverTitle>{texts.table.columns}</PopoverTitle>
        <SortableList
          label={texts.table.columns}
          items={inOrder}
          valueOf={({ name }) => name}
          labelOf={({ label }) => label}
          onOrder={(columns) =>
            onChange(columns.map(({ name }) => name).filter((name) => shown.includes(name)))
          }
        >
          {({ name, label }) => (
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
          )}
        </SortableList>
      </PopoverContent>
    </Popover>
  );
}
