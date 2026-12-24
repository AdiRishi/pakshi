import { useId } from "react";
import { useTranslation } from "react-i18next";

import { keepFocus } from "../components/keep-focus.ts";
import { Alert } from "../components/states.tsx";
import { fieldLabel } from "../content/entries.ts";
import { usePage } from "./data.ts";
import { ActionButtons, OpenButton, useRowActions, type RowProps } from "./row-actions.tsx";
import type { ListedRow } from "./use-listed.ts";

interface RowCardsProps extends Pick<RowProps, "onOpen"> {
  rows: readonly ListedRow[];
}

/** One row below another, with a line for each field. */
export function RowCards({ rows, onOpen }: RowCardsProps) {
  return (
    <ul>
      {rows.map((listed) => (
        <Card key={listed.row.id} {...listed} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function Card(props: RowProps) {
  const { t } = useTranslation();
  const { fields } = usePage();
  const { title, created, texts } = props;
  const titleId = useId();
  const row = useRowActions(props);
  return (
    <li ref={keepFocus} className="border-line grid gap-3 border-b py-5 last:border-b-0">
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
          {created !== undefined && created !== title && (
            <p className="text-muted">{t("records.created", { when: created })}</p>
          )}
        </div>
        <OpenButton title={title} open={row.open} />
      </div>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        {Array.from(texts, ([name, text]) => (
          <div key={name} className="grid sm:col-span-2 sm:grid-cols-subgrid">
            <dt className="text-muted">{fieldLabel(name, fields[name])}</dt>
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
