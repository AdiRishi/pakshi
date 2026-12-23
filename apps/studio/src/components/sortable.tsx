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
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

interface SortableListProps<Item> {
  items: readonly Item[];
  nameOf: (item: Item) => string;
  disabled: boolean;
  onStart?: () => void;
  onChange: (items: Item[]) => void;
  children: (item: Item, index: number) => ReactNode;
}

export function SortableList<Item extends { key: string }>({
  items,
  nameOf,
  disabled,
  onStart,
  onChange,
  children,
}: SortableListProps<Item>) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const indexOf = (key: UniqueIdentifier) => items.findIndex((item) => item.key === key);
  const describe = (key: UniqueIdentifier, at: UniqueIdentifier = key) => {
    const item = items[indexOf(key)];
    return { item: item && nameOf(item), position: indexOf(at) + 1, total: items.length };
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("sortable.start", describe(active.id)),
    onDragOver: ({ active, over }) => t("sortable.over", describe(active.id, over?.id)),
    onDragEnd: ({ active, over }) => t("sortable.end", describe(active.id, over?.id)),
    onDragCancel: ({ active }) => t("sortable.cancel", describe(active.id)),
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
      onDragStart={() => onStart?.()}
      onDragEnd={({ active, over }) => {
        if (over && over.id !== active.id) {
          onChange(arrayMove([...items], indexOf(active.id), indexOf(over.id)));
        }
      }}
    >
      <SortableContext
        items={items.map(({ key }) => key)}
        strategy={verticalListSortingStrategy}
        disabled={disabled}
      >
        <ol>{items.map(children)}</ol>
      </SortableContext>
    </DndContext>
  );
}

interface SortableRowProps {
  id: string;
  name: string;
  summary: ReactNode;
  disabled: boolean;
  /** Sets a row apart when it introduces the ones below it. */
  heading?: boolean;
  /** Sits beside the row, outside the button that expands it. */
  action?: ReactNode;
  panel?: { id: string; expanded: boolean; onToggle: () => void; children: ReactNode } | undefined;
}

export function SortableRow({
  id,
  name,
  summary,
  disabled,
  heading = false,
  action,
  panel,
}: SortableRowProps) {
  const { t } = useTranslation();
  const sortable = useSortable({ id });
  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={clsx(
        "relative rounded-xl bg-white",
        heading && "mt-5 first:mt-0",
        sortable.isDragging && "z-10 shadow-pop",
        panel?.expanded && ["mb-2 ring-1 ring-line", !heading && "mt-2"],
      )}
    >
      <div className="hover:bg-mist flex items-stretch rounded-xl transition-colors duration-150">
        {!disabled && (
          <button
            type="button"
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={t("sortable.drag", { item: name })}
            className="text-control hover:text-ink grid w-10 shrink-0 cursor-grab touch-none place-items-center rounded-xl active:cursor-grabbing"
          >
            <GripVertical aria-hidden className="size-4" />
          </button>
        )}
        {panel ? (
          <button
            type="button"
            aria-expanded={panel.expanded}
            aria-controls={panel.id}
            onClick={panel.onToggle}
            className={clsx(
              "flex min-w-0 flex-1 items-center gap-3 rounded-xl py-3 pr-3 text-left",
              disabled && "pl-3",
            )}
          >
            {summary}
            <ChevronDown
              aria-hidden
              className={clsx(
                "size-4 shrink-0 text-muted transition-transform duration-150",
                panel.expanded && "rotate-180",
              )}
            />
          </button>
        ) : (
          <div
            className={clsx("flex min-w-0 flex-1 items-center gap-3 py-3 pr-3", disabled && "pl-3")}
          >
            {summary}
          </div>
        )}
        {action && <div className="flex items-center pr-1.5">{action}</div>}
      </div>
      {panel?.expanded && (
        <div id={panel.id} className="px-4 pt-3 pb-4 sm:pr-6 sm:pl-10">
          {panel.children}
        </div>
      )}
    </li>
  );
}
