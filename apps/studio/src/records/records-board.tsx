import { Board, Failed, Loading, TextLink } from "@repo/ui";
import { keepPreviousData, queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { api, type Question } from "../api.ts";
import { readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { nothing } from "../lists/address.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";
import { canWith, recordsQuery } from "./data.ts";
import { useDetails } from "./details.ts";
import type { RecordsAddress } from "./look.ts";
import { useCarry } from "./use-carry.ts";
import { isSetBySite } from "./use-record-form.ts";
import { words } from "./words.ts";

/** Enough to work on. The table has the rest. */
const mostCards = 50;

type Asked = Pick<Question<"records.list">, "collection" | "show" | "search" | "where" | "orderBy">;

/** The options that records still have, although a release has taken them away. */
const goneOptions = (asked: Asked, field: string, options: readonly string[]) =>
  queryOptions({
    queryKey: ["records.list", "gone", asked, field],
    queryFn: async ({ signal }) => {
      const gone: string[] = [];
      let found: readonly Row[];
      do {
        const where = { ...asked.where, [field]: { notIn: [...options, ...gone] } };
        const page = { ...asked, where, limit: 100, cursor: null };
        ({ items: found } = await api.call("records.list", page, { signal }));
        gone.push(...new Set(found.flatMap(({ values }) => readText(values[field]) ?? [])));
      } while (found.length);
      return gone;
    },
  });

interface RecordsBoardProps {
  collection: Collection;
  /** The one with the columns. */
  field: string;
  asked: Asked;
  address: RecordsAddress;
  linkTo: (row: Pick<Row, "id">) => ReactElement;
}

/** Records by how far they are, in a column for each option of a field. */
export function RecordsBoard({ collection, field, asked, address, linkTo }: RecordsBoardProps) {
  const text = useWords(words);
  const { name, label, fields } = collection;
  const carry = useCarry(collection);
  const detailsOf = useDetails(collection, [field]);
  const choice = fields[field];
  const options = choice?.kind === "select" ? choice.options : [];
  const isOptional = choice !== undefined && "optional" in choice && choice.optional === true;
  const gone = useQuery({
    ...goneOptions(asked, field, options),
    placeholderData: keepPreviousData,
  });
  const columns = [...options, ...(isOptional ? [nothing] : []), ...(gone.data ?? [])];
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

  const canChange = choice !== undefined && !isSetBySite(choice);
  const nameOf = (option: string) => (option === nothing ? text.isEmpty : option);
  const rows = found.flatMap(({ data }) => data?.items ?? []);
  const titles = found.flatMap(({ data }) => data?.titles ?? []);
  return (
    <Board<Row>
      label={label}
      columns={columns.map((option, at) => {
        const { items = [], total } = found[at]?.data ?? {};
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
      canMove={(row, option) =>
        canChange &&
        canWith(collection, row).change &&
        !gone.data.includes(option) &&
        (row.values[field] ?? null) !== (option === nothing ? null : option)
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
