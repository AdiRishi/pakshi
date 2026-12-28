import {
  columnOrderingFeature,
  columnVisibilityFeature,
  metaHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { Columns3 } from "lucide-react";

import { useUi } from "../app/context.ts";
import { SortableList } from "../lists/sortable-list.tsx";
import type { Column, ColumnBase } from "./column.ts";
import type { ListView } from "./view.ts";

export function useTableColumns<Row extends { readonly id: string }>(
  rows: readonly Row[] | undefined,
  columns: readonly Column<Row>[],
  order: ListView["columns"],
) {
  const table = useTable({
    features: tableFeatures({
      columnOrderingFeature,
      columnVisibilityFeature,
      columnMeta: metaHelper<Column<Row>>(),
    }),
    data: rows ?? [],
    columns: columns.map((column) => ({ id: column.name, meta: column })),
    state: {
      columnOrder: order ? [...order] : [],
      columnVisibility: Object.fromEntries(
        columns.map(({ name, isExtra }) => [name, order ? order.includes(name) : !isExtra]),
      ),
    },
  });
  const visible: Column<Row>[] = [];
  const hidden: Column<Row>[] = [];
  for (const column of table.getAllLeafColumns()) {
    const { meta } = column.columnDef;
    if (meta) (column.getIsVisible() ? visible : hidden).push(meta);
  }
  return { visible, hidden };
}

interface ColumnsProps {
  visible: readonly ColumnBase[];
  hidden: readonly ColumnBase[];
  onChange: (shown: string[]) => void;
}

/** Which columns show, and in which order. */
export function Columns({ visible, hidden, onChange }: ColumnsProps) {
  const { texts } = useUi();
  const shown = visible.map(({ name }) => name);
  const check = ({ name, label }: ColumnBase) => (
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
