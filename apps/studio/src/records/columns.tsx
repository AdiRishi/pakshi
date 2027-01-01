import { useFormat, type Column } from "@repo/ui";

import type { Answer } from "../api.ts";
import type { Titles } from "../fields/describe.ts";
import { ShowAll } from "../fields/show.tsx";
import { useWords } from "../i18n/words.ts";
import { useFieldColumns } from "../lists/field-columns.tsx";
import type { Playing } from "../lists/playing.tsx";
import { nameOfPerson } from "../people/data.ts";
import type { Collection } from "../shell/site.ts";
import { RecordMark } from "./moderation.tsx";
import { words } from "./words.ts";

export type Row = Answer<"records.list">["items"][number];

interface Options {
  collection: Collection;
  titles: Titles;
  playing: Playing;
  selected: readonly string[] | null;
  isDeleted: boolean;
  /** Staff approve them here, so all that waits in each is there to read. */
  isForReview: boolean;
}

/** The column with all that waits. Without it, nobody approves several at once. */
export const whatWaits = "$waits";
/** A table never cuts a name that is shorter. */
const shortName = 40;

/** The fields of a record, whom it belongs to, and since when it is there. */
export function useColumns({
  collection,
  titles,
  playing,
  selected,
  isDeleted,
  isForReview,
}: Options) {
  const text = useWords(words);
  const { moment } = useFormat();
  const ofFields = useFieldColumns<Row>({
    collection,
    titles,
    playing,
    selected,
    isInOneOrder: isDeleted,
  });
  const added = collection.made === "form" ? text.sent : text.added;
  /** All that somebody approves with a row. The name beside it can be the beginning of a longer text. */
  const waitingIn = ({ title, values }: Row) =>
    Object.fromEntries(
      Object.entries(collection.fields).filter(
        ([name, { kind }]) =>
          kind !== "privateLink" &&
          !(name === collection.title && values[name] === title && title.length < shortName),
      ),
    );
  const columns: Column<Row>[] = [
    ...(isForReview
      ? [
          {
            name: whatWaits,
            label: text.whatWaits,
            isText: true,
            cell: (row: Row) => (
              <div className="grid wrap-anywhere whitespace-normal">
                <ShowAll fields={waitingIn(row)} values={row.values} titles={titles} />
              </div>
            ),
          },
        ]
      : []),
    ...ofFields.columns.map((column) => (isForReview ? { ...column, isExtra: true } : column)),
    ...(collection.moderated && !isDeleted
      ? [
          {
            name: "moderation",
            label: text.standing,
            cell: ({ moderation }: Row) => <RecordMark moderation={moderation} />,
          },
        ]
      : []),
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
