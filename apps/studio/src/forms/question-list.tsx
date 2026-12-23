import { arrayMove } from "@dnd-kit/sortable";
import type { FormSummary } from "@pakshi/staff";
import clsx from "clsx";
import { CircleAlert, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SortableList, SortableRow } from "../components/sortable.tsx";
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

export function QuestionList(props: QuestionListProps) {
  const { t } = useTranslation();
  const { items, open, onOpen, onChange, readOnly } = props;
  return (
    <SortableList
      items={items}
      nameOf={({ question }) => question.label || t("forms.untitled")}
      disabled={readOnly}
      onStart={() => onOpen(undefined)}
      onChange={onChange}
    >
      {(item, index) => (
        <QuestionRow
          key={item.key}
          {...props}
          item={item}
          index={index}
          expanded={item.key === open}
        />
      )}
    </SortableList>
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
    <SortableRow
      id={key}
      name={question.label || t("forms.untitled")}
      disabled={readOnly}
      summary={<RowSummary locked={locked} item={item} failed={!readOnly && found.length > 0} />}
      panel={
        readOnly
          ? undefined
          : {
              id: `question-${key}`,
              expanded,
              onToggle: () => onOpen(expanded ? undefined : key),
              children: (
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
              ),
            }
      }
    />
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
