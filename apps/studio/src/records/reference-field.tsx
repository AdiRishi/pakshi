import type { StaffCollection } from "@pakshi/staff";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Select } from "../components/select.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { useScope, type ReferenceFieldProps } from "../content/scope.ts";
import { findCollection, recordTitle } from "./data.ts";
import { PublishedReference } from "./published.tsx";
import { recordsQuery } from "./queries.ts";

export function RecordReference(props: ReferenceFieldProps) {
  const { data: collections } = useQuery(recordCollectionsQuery);
  if (!collections) return <Loading rows={1} />;
  const collection = findCollection(collections, props.input.field.collection);
  return collection ? (
    <PrivateReference {...props} collection={collection} />
  ) : (
    <PublishedReference {...props} />
  );
}

interface PrivateReferenceProps extends ReferenceFieldProps {
  collection: StaffCollection;
}

/** Chooses among the newest records. */
function PrivateReference({ label, input, onChange, collection }: PrivateReferenceProps) {
  const { t } = useTranslation();
  const { readOnly } = useScope();
  const { many = false } = input.field;
  const query = useInfiniteQuery(recordsQuery({ collection: collection.name }));
  const records = query.data?.pages.flatMap(({ items }) => items) ?? [];
  const ids = input.value;
  const set = (value: readonly string[]) =>
    onChange((current) => (current.type === "reference" ? { ...current, value } : current));

  if (query.isError) return <LoadFailed error={query.error} retry={() => query.refetch()} />;
  const options = [
    ...ids
      .filter((id) => !records.some((record) => record.id === id))
      .map((id) => ({ id, title: id })),
    ...records.map((record) => ({
      id: record.id,
      title: recordTitle(collection, record) || record.id,
    })),
  ];
  return (
    <div className="grid gap-2">
      {many ? (
        options.map(({ id, title }) => (
          <Checkbox
            key={id}
            label={title}
            checked={ids.includes(id)}
            disabled={readOnly}
            onChange={(on) => set(on ? [...ids, id] : ids.filter((other) => other !== id))}
          />
        ))
      ) : (
        <Select
          aria-label={label}
          disabled={readOnly}
          value={ids[0] ?? ""}
          onChange={({ target }) => set(target.value ? [target.value] : [])}
        >
          <option value="">{t("content.noOption")}</option>
          {options.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      )}
      {query.hasNextPage && (
        <div>
          <Button
            variant="quiet"
            pending={query.isFetchingNextPage}
            onClick={() => {
              query.fetchNextPage().catch(reportError);
            }}
          >
            {t("records.more")}
          </Button>
        </div>
      )}
    </div>
  );
}
