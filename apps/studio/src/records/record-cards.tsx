import type { StaffCollection } from "@pakshi/staff";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Alert } from "../components/states.tsx";
import { fieldLabel } from "../content/entries.ts";
import { ActionButtons, EditButton, useRowActions, type RowProps } from "./row-actions.tsx";
import type { ListedRecord } from "./use-listed.ts";

interface RecordCardsProps extends Pick<RowProps, "onOpen"> {
  collection: StaffCollection;
  records: readonly ListedRecord[];
}

/** One record below another, with a line for each field. */
export function RecordCards({ collection, records, onOpen }: RecordCardsProps) {
  return (
    <ul>
      {records.map((listed) => (
        <Card key={listed.record.id} {...listed} collection={collection} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function Card({ created, texts, ...props }: RowProps & ListedRecord) {
  const { t } = useTranslation();
  const { title, collection } = props;
  const titleId = useId();
  const row = useRowActions(props);
  return (
    <li className="border-line grid gap-3 border-b py-5 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={titleId}
            ref={row.heading}
            tabIndex={-1}
            className="text-base font-medium wrap-anywhere outline-none"
          >
            {title}
          </h2>
          <p className="text-muted">{t("records.created", { when: created })}</p>
        </div>
        <EditButton title={title} edit={row.edit} />
      </div>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        {Array.from(texts, ([name, text]) => (
          <div key={name} className="grid sm:col-span-2 sm:grid-cols-subgrid">
            <dt className="text-muted">{fieldLabel(name, collection.fields[name])}</dt>
            <dd className="wrap-anywhere whitespace-pre-line">{text}</dd>
          </div>
        ))}
      </dl>
      {row.problem && <Alert>{row.problem}</Alert>}
      {row.actions.length > 0 && (
        <fieldset aria-labelledby={titleId} className="flex min-w-0 flex-wrap gap-2">
          <ActionButtons {...row} />
        </fieldset>
      )}
    </li>
  );
}
