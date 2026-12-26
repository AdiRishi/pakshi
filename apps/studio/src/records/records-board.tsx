import { Board, Failed, Loading, TextLink } from "@repo/ui";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { Question } from "../api.ts";
import { readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { nothing } from "../lists/address.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { recordsQuery } from "./data.ts";
import { useDetails } from "./details.ts";
import type { RecordsAddress } from "./look.ts";
import { useCarry } from "./use-carry.ts";
import { isSetBySite } from "./use-record-form.ts";
import { words } from "./words.ts";

/** Enough to work on. The table has the rest. */
const mostCards = 50;

interface RecordsBoardProps {
  collection: Collection;
  /** The one with the columns. */
  field: string;
  asked: Pick<Question<"records.list">, "collection" | "show" | "search" | "where" | "orderBy">;
  address: RecordsAddress;
  linkTo: (row: Pick<Row, "id">) => ReactElement;
}

/** Records by how far they are, in a column for each option of a field. */
export function RecordsBoard({ collection, field, asked, address, linkTo }: RecordsBoardProps) {
  const text = useWords(words);
  const { name, label, fields, can } = collection;
  const carry = useCarry(name);
  const detailsOf = useDetails(collection, [field]);
  const choice = fields[field];
  const options = choice?.kind === "select" ? choice.options : [];
  const isOptional = choice !== undefined && "optional" in choice && choice.optional === true;
  const columns = [...options, ...(isOptional ? [nothing] : [])];
  const found = useQueries({
    queries: columns.map((option) => ({
      ...recordsQuery({
        ...asked,
        where: { ...asked.where, [field]: option === nothing ? null : option },
        limit: mostCards,
        cursor: null,
        total: true,
      }),
      placeholderData: keepPreviousData,
    })),
  });
  // A release can take an option away that records still have.
  const gone = useQuery({
    ...recordsQuery({
      ...asked,
      where: { ...asked.where, [field]: { notIn: options } },
      limit: 100,
      cursor: null,
    }),
    placeholderData: keepPreviousData,
  });
  const failed = [...found, gone].find(({ error, data }) => error && !data);
  if (failed?.error)
    return (
      <Failed
        error={failed.error}
        onRetry={async () => {
          await Promise.all([...found, gone].map((query) => query.refetch()));
        }}
      />
    );
  if (!gone.data || found.some(({ data }) => !data)) return <Loading lines={8} />;

  const canChange = can.change && choice !== undefined && !isSetBySite(choice);
  const nameOf = (option: string) => (option === nothing ? text.isEmpty : option);
  const rows = [...found, gone].flatMap(({ data }) => data?.items ?? []);
  const titles = [...found, gone].flatMap(({ data }) => data?.titles ?? []);
  const goneOptions = Map.groupBy(gone.data.items, ({ values }) => readText(values[field]) ?? "");
  return (
    <Board<Row>
      label={label}
      columns={[
        ...columns.map((option, at) => ({ option, ...found[at]?.data })),
        ...[...goneOptions].map(([option, items]) => ({ option, items, total: items.length })),
      ].map(({ option, items = [], total }) => {
        const count = total ?? items.length;
        const filters = { ...address.filters, [field]: { choices: [option] } };
        return {
          id: option,
          name: nameOf(option),
          cards: items,
          count,
          ...(count > items.length && {
            note: (
              <TextLink
                link={
                  <Link
                    to="/records/$collection"
                    params={{ collection: name }}
                    search={{ ...address, list: "all", look: "table", filters }}
                  />
                }
              >
                {text.showAll}
              </TextLink>
            ),
          }),
        };
      })}
      titleOf={({ title }) => title || text.untitled}
      linkTo={linkTo}
      canMove={({ values }, option) =>
        canChange &&
        columns.includes(option) &&
        (values[field] ?? null) !== (option === nothing ? null : option)
      }
      onMove={async ({ id, to }) => {
        const row = rows.find((one) => one.id === id);
        if (!row) return;
        const value = to === nothing ? null : to;
        await carry(row, { [field]: value }, text.isNow(row.title || text.untitled, nameOf(to)));
      }}
    >
      {(row) =>
        detailsOf(row, titles).map((line) => (
          <p key={line} className="text-muted-foreground wrap-anywhere">
            {line}
          </p>
        ))
      }
    </Board>
  );
}
