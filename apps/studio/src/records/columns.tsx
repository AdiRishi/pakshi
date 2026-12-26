import { useFormat, type Column } from "@repo/ui";

import type { Answer } from "../api.ts";
import type { Titles } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { useFieldColumns } from "../lists/field-columns.tsx";
import type { Playing } from "../lists/playing.tsx";
import { nameOfPerson } from "../people/data.ts";
import type { Collection } from "../shell/site.ts";
import { words } from "./words.ts";

export type Row = Answer<"records.list">["items"][number];

interface Options {
  collection: Collection;
  titles: Titles;
  playing: Playing;
  isDeleted: boolean;
}

/** The fields of a record, whom it belongs to, and since when it is there. */
export function useColumns({ collection, titles, playing, isDeleted }: Options) {
  const text = useWords(words);
  const { moment } = useFormat();
  const ofFields = useFieldColumns<Row>({ collection, titles, playing, isInOneOrder: isDeleted });
  const added = collection.made === "form" ? text.sent : text.added;
  const columns: Column<Row>[] = [
    ...ofFields.columns,
    ...(collection.owned
      ? [
          {
            name: "accountId",
            label: text.belongsTo,
            cell: ({ account }: Row) => (account ? nameOfPerson(account) || text.ownerUnnamed : ""),
          },
        ]
      : []),
    {
      name: "createdAt",
      label: isDeleted ? text.deletedOn : added,
      isSortable: ofFields.isSortable("createdAt"),
      cell: ({ createdAt, deletedAt }) => moment(deletedAt ?? createdAt),
    },
  ];
  return { ...ofFields, columns };
}
