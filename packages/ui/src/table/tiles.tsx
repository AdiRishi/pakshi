import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import type { ReactNode } from "react";

import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";
import type { Medium } from "../media/medium.ts";
import { Thumbnail } from "../media/thumbnail.tsx";
import { ToBar } from "./bulk-bar.tsx";
import type { TitleColumn } from "./column.ts";
import { isSelected, selectOnPage, type Selection } from "./view.ts";

interface TilesProps<Row> {
  label: string;
  rows: readonly Row[];
  title: TitleColumn<Row>;
  tile: Tile<Row>;
  selection: Selection;
  /** Missing if there is nothing to do with several of them. */
  onSelect: ((selection: Selection) => void) | undefined;
  barId: string | undefined;
  isLoading?: boolean;
}

/** How a list shows its rows as pictures. */
export interface Tile<Row> {
  readonly medium: (row: Row) => Medium;
  /** What stands below its name, such as how large it is. */
  readonly detail: (row: Row) => ReactNode;
}

/** The rows of a list as pictures beside each other. */
export function Tiles<Row extends { readonly id: string }>({
  label,
  rows,
  title,
  tile,
  selection,
  onSelect,
  barId,
  isLoading = false,
}: TilesProps<Row>) {
  const { texts } = useUi();
  const ids = rows.map(({ id }) => id);
  const selected = ids.filter((id) => isSelected(selection, id));
  const list = (
    <ul
      aria-label={label}
      aria-busy={isLoading}
      className="grid grid-cols-2 gap-x-4 gap-y-6 px-(--ui-inset) py-1 aria-busy:opacity-60 @xl:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-6"
    >
      {rows.map((row) => {
        const name = title.textOf(row);
        const isChosen = selected.includes(row.id);
        return (
          <li
            key={row.id}
            data-selected={isChosen || undefined}
            className="group focus-within:outline-ring data-selected:outline-foreground relative min-w-0 focus-within:outline-2 focus-within:outline-offset-2 data-selected:outline-2 data-selected:outline-offset-2"
          >
            <Thumbnail medium={tile.medium(row)} />
            <p className="mt-2 truncate">
              {title.linkTo ? (
                <PlainLink
                  link={title.linkTo(row)}
                  className="outline-none after:absolute after:inset-0"
                >
                  {name}
                </PlainLink>
              ) : (
                name
              )}
            </p>
            <p className="text-muted-foreground truncate text-xs">{tile.detail(row)}</p>
            {onSelect && (
              <span className="bg-background absolute start-1 top-1 z-1 flex p-1.5">
                <Checkbox
                  aria-label={texts.table.select(name)}
                  checked={isChosen}
                  onCheckedChange={(next) =>
                    onSelect(
                      selectOnPage(
                        selection,
                        ids,
                        next === true
                          ? [...selected, row.id]
                          : selected.filter((id) => id !== row.id),
                      ),
                    )
                  }
                >
                  <CheckboxIndicator />
                </Checkbox>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (!onSelect) return list;
  return (
    <>
      <label className="flex w-fit items-center gap-2 px-(--ui-inset) pt-1 pb-3">
        <Checkbox
          checked={selected.length === ids.length || (selected.length > 0 && "indeterminate")}
          onCheckedChange={(next) =>
            onSelect(selectOnPage(selection, ids, next === true ? ids : []))
          }
        >
          <CheckboxIndicator />
        </Checkbox>
        {texts.table.selectPage}
      </label>
      {barId !== undefined && <ToBar barId={barId} />}
      {list}
    </>
  );
}
