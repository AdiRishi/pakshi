import type { Field, StaffCollection } from "@pakshi/staff";
import clsx from "clsx";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Alert } from "../components/states.tsx";
import { fieldLabel, titleField } from "../content/entries.ts";
import {
  ActionButtons,
  ActionMenu,
  EditButton,
  useRowActions,
  type RowProps,
} from "./row-actions.tsx";
import type { ListedRecord } from "./use-listed.ts";
import { orderOf, type RecordsView } from "./view.ts";

interface RecordTableProps extends Pick<RowProps, "onOpen"> {
  label: string;
  collection: StaffCollection;
  records: readonly ListedRecord[];
  view: RecordsView;
}

/** One row for each record. The name and the actions stay in view beside many fields. */
export function RecordTable({ label, collection, records, view, onOpen }: RecordTableProps) {
  const { t } = useTranslation();
  const { fields } = collection;
  const named = titleField(fields);
  // A field that nothing here has a value for would only push the others apart.
  const columns = Object.keys(fields).filter((name) =>
    records.some(({ texts }) => texts.has(name)),
  );
  const { sort, order } = orderOf(view);
  const sorted = (name: string) =>
    name === sort ? (order === "asc" ? "ascending" : "descending") : undefined;
  const heading = "py-2 pr-5 text-left font-normal whitespace-nowrap";
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The keyboard has no other way to scroll it sideways.
    <section aria-label={label} tabIndex={0} className="overflow-x-auto">
      <table className="w-full">
        <thead className="text-muted border-line border-b">
          <tr>
            <th
              scope="col"
              aria-sort={sorted(named ?? "createdAt")}
              className={clsx(heading, "sticky left-0 bg-white")}
            >
              {named === undefined ? t("records.createdAt") : fieldLabel(named, fields[named])}
            </th>
            {columns.map((name) => (
              <th key={name} scope="col" aria-sort={sorted(name)} className={heading}>
                {fieldLabel(name, fields[name])}
              </th>
            ))}
            {named !== undefined && (
              <th scope="col" aria-sort={sorted("createdAt")} className={heading}>
                {t("records.createdAt")}
              </th>
            )}
            <th scope="col" className="sticky right-0 bg-white py-2 text-right font-normal">
              <span className="sr-only">{t("records.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-line divide-y">
          {records.map((listed) => (
            <Row
              key={listed.record.id}
              {...listed}
              collection={collection}
              columns={columns}
              dated={named !== undefined}
              onOpen={onOpen}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Text that needs a wide column to be worth reading, rather than a word on each line. */
function isLong(field: Field | undefined) {
  return field?.type === "text" && field.multiline === true;
}

interface TableRowProps extends RowProps, ListedRecord {
  columns: readonly string[];
  /** Whether the date the record was added has its own column. */
  dated: boolean;
}

function Row({ created, texts, columns, dated, ...props }: TableRowProps) {
  const { title, collection } = props;
  const titleId = useId();
  const row = useRowActions(props);
  const cell = "py-1.5 pr-5 align-middle tabular-nums";
  return (
    <>
      <tr className="group">
        <th
          scope="row"
          className="group-hover:bg-mist sticky left-0 max-w-64 min-w-36 bg-white py-1.5 pr-5 text-left align-middle"
        >
          <span
            id={titleId}
            ref={row.heading}
            tabIndex={-1}
            className="line-clamp-2 font-medium wrap-anywhere outline-none"
          >
            {title}
          </span>
        </th>
        {columns.map((name) => (
          <td key={name} className={clsx(cell, "group-hover:bg-mist")}>
            <span
              title={texts.get(name)}
              className={clsx(
                "line-clamp-2 max-w-72 wrap-break-word whitespace-pre-line",
                isLong(collection.fields[name]) ? "min-w-56" : "min-w-24",
              )}
            >
              {texts.get(name)}
            </span>
          </td>
        ))}
        {dated && (
          <td className={clsx(cell, "text-muted group-hover:bg-mist whitespace-nowrap")}>
            {created}
          </td>
        )}
        <td className="group-hover:bg-mist sticky right-0 bg-white py-1.5 pl-3 align-middle">
          <fieldset
            aria-labelledby={titleId}
            className="flex min-w-0 items-center justify-end gap-1.5"
          >
            {row.actions.length > 2 ? (
              <ActionMenu title={title} row={row} />
            ) : (
              <ActionButtons {...row} />
            )}
            <EditButton title={title} edit={row.edit} />
          </fieldset>
        </td>
      </tr>
      {row.problem && (
        <tr>
          <td colSpan={columns.length + (dated ? 3 : 2)} className="pb-3">
            <Alert>{row.problem}</Alert>
          </td>
        </tr>
      )}
    </>
  );
}
