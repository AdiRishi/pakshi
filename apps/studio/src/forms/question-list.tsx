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
import type { FormSummary } from "@pakshi/staff";
import clsx from "clsx";
import { ChevronDown, CircleAlert, GripVertical, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useLocale } from "../i18n/index.ts";
import { controlIcons, describeLimits } from "./controls.ts";
import { QuestionFields } from "./question-fields.tsx";
import { requiredControl, type EditableQuestion, type Problem } from "./questions.ts";

interface QuestionListProps {
  form: FormSummary;
  items: EditableQuestion[];
  problems: ReadonlyMap<string, readonly Problem[]>;
  open: string | undefined;
  onOpen: (key: string | undefined) => void;
  onChange: (items: EditableQuestion[]) => void;
  onRemove: (item: EditableQuestion) => void;
  readOnly: boolean;
}

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export function QuestionList(props: QuestionListProps) {
  const { t } = useTranslation();
  const { items, open, onOpen, onChange, readOnly } = props;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const indexOf = (key: UniqueIdentifier) => items.findIndex((item) => item.key === key);
  const describe = (key: UniqueIdentifier, at: UniqueIdentifier = key) => ({
    question: items[indexOf(key)]?.question.label || t("forms.untitled"),
    position: indexOf(at) + 1,
    total: items.length,
  });
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("forms.dragStart", describe(active.id)),
    onDragOver: ({ active, over }) => t("forms.dragOver", describe(active.id, over?.id)),
    onDragEnd: ({ active, over }) => t("forms.dragEnd", describe(active.id, over?.id)),
    onDragCancel: ({ active }) => t("forms.dragCancel", describe(active.id)),
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[vertical]}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t("forms.dragHelp") },
      }}
      onDragStart={() => onOpen(undefined)}
      onDragEnd={({ active, over }) => {
        if (over && over.id !== active.id) {
          onChange(arrayMove(items, indexOf(active.id), indexOf(over.id)));
        }
      }}
    >
      <SortableContext
        items={items.map(({ key }) => key)}
        strategy={verticalListSortingStrategy}
        disabled={readOnly}
      >
        <ol>
          {items.map((item, index) => (
            <QuestionRow
              key={item.key}
              {...props}
              item={item}
              index={index}
              expanded={item.key === open}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

interface QuestionRowProps extends QuestionListProps {
  item: EditableQuestion;
  index: number;
  expanded: boolean;
}

function QuestionRow({
  form,
  items,
  item,
  index,
  problems,
  expanded,
  onOpen,
  onChange,
  onRemove,
  readOnly,
}: QuestionRowProps) {
  const { t } = useTranslation();
  const { key, question } = item;
  const sortable = useSortable({ id: key });
  const label = question.label || t("forms.untitled");
  const panel = `question-${key}`;
  const found = problems.get(key) ?? [];
  const locked =
    question.required === true &&
    requiredControl(form, question.id) === question.control &&
    !items.some((other) => other !== item && other.question.id.trim() === question.id.trim());
  const takenIds = new Set(
    [
      ...items.filter((other) => other !== item),
      ...form.questions.map((live) => ({ question: live })),
    ].map((other) => other.question.id),
  );

  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={clsx(
        "relative rounded-xl bg-white",
        sortable.isDragging && "z-10 shadow-pop",
        expanded && "my-2 ring-1 ring-line",
      )}
    >
      <div className="hover:bg-mist flex items-stretch rounded-xl transition-colors duration-150">
        {!readOnly && (
          <button
            type="button"
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={t("forms.drag", { question: label })}
            className="text-control hover:text-ink grid w-10 shrink-0 cursor-grab touch-none place-items-center rounded-xl active:cursor-grabbing"
          >
            <GripVertical aria-hidden className="size-4" />
          </button>
        )}
        {readOnly ? (
          <div className="flex min-w-0 flex-1 items-center gap-3 p-3">
            <RowSummary locked={locked} item={item} failed={false} />
          </div>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panel}
            onClick={() => onOpen(expanded ? undefined : key)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-3 pr-3 text-left"
          >
            <RowSummary locked={locked} item={item} failed={found.length > 0} />
            <ChevronDown
              aria-hidden
              className={clsx(
                "size-4 shrink-0 text-muted transition-transform duration-150",
                expanded && "rotate-180",
              )}
            />
          </button>
        )}
      </div>
      {expanded && (
        <div id={panel} className="px-4 pt-3 pb-4 sm:pr-6 sm:pl-10">
          <QuestionFields
            form={form}
            item={item}
            locked={locked}
            takenIds={takenIds}
            problems={found}
            position={{ first: index === 0, last: index === items.length - 1 }}
            onChange={(next) => onChange(items.with(index, next))}
            onMove={
              items.length > 1
                ? (offset) => onChange(arrayMove(items, index, index + offset))
                : undefined
            }
            onRemove={() => onRemove(item)}
          />
        </div>
      )}
    </li>
  );
}

interface RowSummaryProps {
  locked: boolean;
  item: EditableQuestion;
  failed: boolean;
}

function RowSummary({ locked, item: { question }, failed }: RowSummaryProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const Icon = controlIcons[question.control];
  const control = t(`forms.control.${question.control}`);
  const limits = describeLimits(t, question, locale);
  return (
    <>
      <Icon aria-hidden className="text-muted size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={clsx("truncate font-medium", !question.label && "text-muted")}>
            {question.label || t("forms.untitled")}
          </span>
          {failed && <CircleAlert aria-hidden className="text-beak-ink size-4 shrink-0" />}
        </span>
        <span className="text-muted mt-0.5 block truncate">
          {limits ? t("forms.summary", { control, limits }) : control}
        </span>
      </span>
      <span className="text-muted hidden shrink-0 items-center gap-3 sm:flex">
        {locked && (
          <span className="flex items-center gap-1.5">
            <Lock aria-hidden className="size-3.5" />
            {t("forms.lockedTag")}
          </span>
        )}
        {question.required && <span>{t("forms.requiredTag")}</span>}
      </span>
    </>
  );
}
