import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type Modifier,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { ChevronDown, GripVertical } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

interface SortableListProps<Item> {
  items: readonly Item[];
  nameOf: (item: Item) => string;
  disabled: boolean;
  onChange: (items: Item[]) => void;
  children: (item: Item, index: number) => ReactNode;
}

/** A list that somebody can put in another order by dragging, or with the keyboard. */
export function SortableList<Item extends { readonly id: string }>({
  items,
  nameOf,
  disabled,
  onChange,
  children,
}: SortableListProps<Item>) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const indexOf = (id: UniqueIdentifier) => items.findIndex((item) => item.id === id);
  const say = (id: UniqueIdentifier, at: UniqueIdentifier = id) => {
    const item = items[indexOf(id)];
    return { item: item && nameOf(item), position: indexOf(at) + 1, total: items.length };
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("sortable.start", say(active.id)),
    onDragOver: ({ active, over }) => t("sortable.over", say(active.id, over?.id)),
    onDragEnd: ({ active, over }) => t("sortable.end", say(active.id, over?.id)),
    onDragCancel: ({ active }) => t("sortable.cancel", say(active.id)),
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[vertical]}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t("sortable.help") },
      }}
      onDragEnd={({ active, over }) => {
        if (over && over.id !== active.id)
          onChange(arrayMove([...items], indexOf(active.id), indexOf(over.id)));
      }}
    >
      <SortableContext
        items={items.map(({ id }) => id)}
        strategy={verticalListSortingStrategy}
        disabled={disabled}
      >
        <ol className="ring-line divide-line divide-y rounded-xl ring-1 ring-inset empty:hidden">
          {items.map(children)}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

interface SortableRowProps {
  id: string;
  name: string;
  summary: ReactNode;
  disabled: boolean;
  /** Beside the row, outside the button that opens it. */
  action?: ReactNode;
  panel?: { isOpen: boolean; onToggle: () => void; children: ReactNode } | undefined;
}

export function SortableRow({ id, name, summary, disabled, action, panel }: SortableRowProps) {
  const { t } = useTranslation();
  const sortable = useSortable({ id, disabled });
  const panelId = `${id}-panel`;
  // Closing it must not stop a file that is on its way in there.
  const [wasOpen, setWasOpen] = useState(false);
  if (panel?.isOpen && !wasOpen) setWasOpen(true);
  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={clsx("relative first:rounded-t-xl last:rounded-b-xl", {
        "bg-raised shadow-pop z-10 rounded-xl": sortable.isDragging,
      })}
    >
      <div className="flex items-stretch">
        {!disabled && (
          <button
            type="button"
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={t("sortable.drag", { item: name })}
            className="text-control hover:text-ink grid w-11 shrink-0 cursor-grab touch-none place-items-center rounded-xl -outline-offset-2 active:cursor-grabbing lg:w-10"
          >
            <GripVertical aria-hidden className="size-4.5" />
          </button>
        )}
        {panel ? (
          <button
            type="button"
            aria-expanded={panel.isOpen}
            aria-controls={panelId}
            onClick={panel.onToggle}
            className={clsx(
              "flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl py-2.5 pr-3 text-left -outline-offset-2",
              disabled && "pl-4",
            )}
          >
            {summary}
            <ChevronDown
              aria-hidden
              className={clsx(
                "text-muted-foreground size-4 shrink-0 transition-transform duration-150",
                panel.isOpen && "rotate-180",
              )}
            />
          </button>
        ) : (
          <div
            className={clsx(
              "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 pr-3",
              disabled && "pl-4",
            )}
          >
            {summary}
          </div>
        )}
        {action && <div className="flex items-center pr-1">{action}</div>}
      </div>
      {panel && wasOpen && (
        <div id={panelId} hidden={!panel.isOpen} className="px-4 pt-2 pb-5 sm:pl-10">
          {panel.children}
        </div>
      )}
    </li>
  );
}
