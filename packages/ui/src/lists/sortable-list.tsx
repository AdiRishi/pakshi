import type { Reorder } from "@ui-sdk/core";
import { usePart, usePrimitive } from "@ui-sdk/react/primitive";
import clsx from "clsx";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, GripVertical } from "lucide-react";
import type { ReactNode } from "react";

import { ActionMenu } from "../actions/menu.tsx";
import { useUi } from "../app/context.ts";
import { sortable } from "./sortable.ts";

interface SortableListProps<Item> {
  label: string;
  items: readonly Item[];
  /** What tells the items apart. It stays the same when they move. */
  valueOf: (item: Item) => string;
  /** What an item is called, for screen readers and agents. */
  labelOf: (item: Item) => string;
  onOrder: (items: Item[]) => void;
  /** Items side by side that wrap, such as pictures. */
  isGrid?: boolean;
  children: (item: Item) => ReactNode;
}

/**
 * Things in an order that somebody chooses. They drag the handle, move it with the arrow keys after
 * a press on the space bar, or choose the place from its menu.
 */
export function SortableList<Item>({
  label,
  items,
  valueOf,
  labelOf,
  onOrder,
  isGrid = false,
  children,
}: SortableListProps<Item>) {
  const { texts } = useUi();
  const byValue = new Map(items.map((item) => [valueOf(item), item]));
  const nameOf = (value: string) => {
    const item = byValue.get(value);
    return item === undefined ? value : labelOf(item);
  };
  const list = usePrimitive(sortable, {
    order: [...byValue.keys()],
    onOrderChange: (order) => onOrder(order.flatMap((value) => byValue.get(value) ?? [])),
    orientation: isGrid ? "grid" : "vertical",
    labelOf: nameOf,
    message: texts.sort.moved,
  });
  const { reorder } = list.api;
  const last = items.length - 1;

  return usePart(
    list,
    "root",
    {},
    {
      "aria-label": label,
      className: isGrid
        ? "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3 p-0"
        : "border-border m-0 list-none border-t p-0",
      children: ({ order }) =>
        order.map((value, at) => {
          const item = byValue.get(value);
          const move = (to: number) => () => {
            reorder.move(value, to);
          };
          return (
            item !== undefined && (
              <Item key={value} value={value} isGrid={isGrid}>
                <Handle value={value} reorder={reorder} isCarrying={list.api.isCarrying}>
                  <ActionMenu
                    variant="quiet"
                    label={texts.sort.move(labelOf(item))}
                    groups={[
                      [
                        {
                          label: texts.sort.up,
                          icon: <ArrowUp aria-hidden />,
                          isDisabled: at === 0,
                          onAction: move(at - 1),
                        },
                        {
                          label: texts.sort.down,
                          icon: <ArrowDown aria-hidden />,
                          isDisabled: at === last,
                          onAction: move(at + 1),
                        },
                      ],
                      [
                        {
                          label: texts.sort.first,
                          icon: <ArrowUpToLine aria-hidden />,
                          isDisabled: at === 0,
                          onAction: move(0),
                        },
                        {
                          label: texts.sort.last,
                          icon: <ArrowDownToLine aria-hidden />,
                          isDisabled: at === last,
                          onAction: move(last),
                        },
                      ],
                    ]}
                  >
                    <GripVertical aria-hidden />
                  </ActionMenu>
                </Handle>
                <div className="min-h-8 min-w-0 flex-1 content-center wrap-anywhere">
                  {children(item)}
                </div>
              </Item>
            )
          );
        }),
    },
    "ul",
  );
}

interface ItemProps {
  value: string;
  isGrid: boolean;
  children: ReactNode;
}

const Item = ({ value, isGrid, children }: ItemProps) =>
  usePart(
    sortable,
    "item",
    { value },
    {
      className: clsx(
        "bg-background relative data-dragging:z-10 data-moving:bg-muted data-dragging:[translate:var(--drag-x,0)_var(--drag-y,0)]",
        !isGrid && "border-border flex items-start gap-2 border-b py-1.5",
        isGrid && "border-border border",
      ),
      children,
    },
    "li",
  );

interface HandleProps {
  value: string;
  reorder: Pick<Reorder, "keydown" | "pointerdown">;
  isCarrying: () => boolean;
  children: ReactNode;
}

/**
 * A press on the handle opens its menu, and a drag carries the item. The handlers run before those
 * of the menu, which would open at the first touch and at every arrow key.
 */
const Handle = ({ value, reorder, isCarrying, children }: HandleProps) => (
  <span
    className="touch-none select-none"
    onPointerDownCapture={(event) => {
      reorder.pointerdown(event.nativeEvent, value);
      event.stopPropagation();
    }}
    onKeyDownCapture={(event) => {
      if (event.key === "Enter" && !isCarrying()) return;
      if (reorder.keydown(event.nativeEvent, value)) event.stopPropagation();
    }}
  >
    {children}
  </span>
);
