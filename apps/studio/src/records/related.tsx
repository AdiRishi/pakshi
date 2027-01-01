import { LinkList, Section, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useDescribe, type Titles } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { recordsQuery } from "./data.ts";
import { linkToRecord } from "./link.ts";
import { words } from "./words.ts";

/** What points at this one, such as the bookings of a class. */
export function Related({
  collection,
  id,
  title,
}: {
  collection: string;
  id: string;
  title: string;
}) {
  const { collections } = useSite();
  return collections.flatMap((other) =>
    Object.entries(other.fields).flatMap(([name, field]) => {
      if (field.kind !== "reference" || field.to !== collection || !other.filters.includes(name))
        return [];
      const isEntry = other.made === "content" || other.made === "single";
      const One = isEntry ? EntriesOf : RecordsOf;
      const by = { field: name, isMany: field.many ?? false, id, title };
      return [<One key={`${other.name} ${name}`} collection={other} by={by} />];
    }),
  );
}

const most = 10;

interface RecordsOfProps {
  collection: Collection;
  /** The field that points at what they belong to, and that one with its name. */
  by: {
    readonly field: string;
    readonly isMany?: boolean;
    /** It is what somebody typed, such as their address, and not an ID. */
    readonly isTyped?: boolean;
    readonly id: string;
    readonly title: string;
  };
}

/** The newest records of something, on its page. Nothing if there are none. */
export function RecordsOf(props: RecordsOfProps) {
  const { collection, by } = props;
  const { data } = useQuery(
    recordsQuery({ ...pointingAt(collection, by), show: "all", search: null }),
  );
  return (
    data && (
      <Pointing
        {...props}
        titles={data.titles}
        hasMore={data.nextCursor !== null}
        rows={data.items.map((record) => ({ ...record, at: record.createdAt }))}
      />
    )
  );
}

/** The same for the entries of the website, such as the articles of an author. */
function EntriesOf(props: RecordsOfProps) {
  const { collection, by } = props;
  const [language] = useSite().languages;
  const { data } = useQuery(
    ask("content.list", { ...pointingAt(collection, by), language, show: "all", search: null }),
  );
  return (
    data && (
      <Pointing
        {...props}
        titles={data.titles}
        hasMore={data.nextCursor !== null}
        rows={data.items.map((entry) => ({ ...entry, at: entry.updatedAt }))}
      />
    )
  );
}

const pointingAt = ({ name }: Collection, { field, isMany, id }: RecordsOfProps["by"]) => ({
  collection: name,
  where: { [field]: isMany ? { has: id } : id },
  orderBy: [],
  limit: most,
  cursor: null,
});

interface PointingProps extends RecordsOfProps {
  titles: Titles;
  hasMore: boolean;
  rows: readonly {
    readonly id: string;
    readonly title: string;
    readonly values: Values;
    readonly at: number;
  }[];
}

function Pointing({ collection, by, titles, hasMore, rows }: PointingProps) {
  const text = useWords(words);
  const { moment } = useFormat();
  const describe = useDescribe();
  const { name, label, fields, columns, made } = collection;
  if (!rows.length) return null;
  const more = columns.filter((column) => column !== by.field && fields[column]).slice(0, 3);
  return (
    <Section
      title={label}
      action={
        hasMore
          ? {
              label: text.all,
              link: (
                <Link
                  to={made === "content" ? "/content/$collection" : "/records/$collection"}
                  params={{ collection: name }}
                  search={{
                    list: "all",
                    ...(by.isTyped
                      ? { q: by.id }
                      : {
                          filters: { [by.field]: { picked: [{ value: by.id, label: by.title }] } },
                        }),
                  }}
                />
              ),
            }
          : undefined
      }
    >
      <LinkList
        label={label}
        rows={rows.map(({ id, title, values, at }) => ({
          id,
          label: title || text.untitled,
          detail:
            more
              .flatMap((column) => {
                const field = fields[column];
                const said = field && describe(field, values[column], titles);
                return said && said !== title ? [said] : [];
              })
              .join(", ") || undefined,
          end: moment(at),
          link: <Link {...linkToRecord(collection, id)} />,
        }))}
      />
    </Section>
  );
}
