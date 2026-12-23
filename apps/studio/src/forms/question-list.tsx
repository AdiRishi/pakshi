import { arrayMove } from "@dnd-kit/sortable";
import { localizeQuestion, type Control, type FormSummary } from "@pakshi/staff";
import clsx from "clsx";
import { CircleAlert, CornerDownRight, Lock, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconButton } from "../components/button.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { useLocale } from "../i18n/index.ts";
import { AddMenu } from "./add-menu.tsx";
import { controlIcons, describeCondition, describeLimits } from "./controls.ts";
import { conditionProblem, requiredControl, type Problem } from "./problems.ts";
import { QuestionFields, RowActions, StepFields } from "./question-fields.tsx";
import {
  isQuestion,
  languagesOf,
  parentOf,
  shownText,
  toQuestions,
  untranslated,
  type Condition,
  type QuestionRow,
  type Row,
} from "./rows.ts";
import { TranslationFields } from "./translation-fields.tsx";

interface QuestionListProps {
  form: FormSummary;
  items: Row[];
  language: string;
  problems: ReadonlyMap<string, readonly Problem[]>;
  open: string | undefined;
  onOpen: (key: string | undefined) => void;
  onChange: (items: Row[]) => void;
  onAdd: (control: Control, index: number) => void;
  onStartStep: (index: number) => void;
  onRemove: (item: Row) => void;
  readOnly: boolean;
}

export function QuestionList(props: QuestionListProps) {
  const { t } = useTranslation();
  const { form, items, language, open, onOpen, onChange, onAdd, onStartStep, readOnly } = props;
  const { original } = languagesOf(form);
  const translating = language !== original;
  const stepped = items.some(({ kind }) => kind === "step");
  const untitledStart = stepped && items[0]?.kind === "question";

  function nameOf(row: Row) {
    return row.kind === "step"
      ? shownText(row.title, language, original) || t("forms.step.untitled")
      : shownText(row.label, language, original) || t("forms.untitled");
  }

  return (
    <>
      {untitledStart && (
        <div
          className={clsx(
            "text-muted flex min-h-11 items-center gap-x-3 pr-1.5",
            readOnly || translating ? "pl-3" : "pl-10",
          )}
        >
          <StepNumber position={1} />
          <span className="flex-1">{t("forms.step.untitledFirst")}</span>
          {!readOnly && !translating && (
            <>
              <button
                type="button"
                onClick={() => onStartStep(0)}
                className="text-ink decoration-control hover:decoration-ink underline underline-offset-4"
              >
                {t("forms.step.addTitle")}
              </button>
              <AddToStep
                controls={form.controls}
                name={t("forms.step.numbered", { position: 1 })}
                onAdd={(control) => onAdd(control, 0)}
              />
            </>
          )}
        </div>
      )}
      <SortableList
        items={items}
        nameOf={nameOf}
        disabled={readOnly || translating}
        onStart={() => onOpen(undefined)}
        onChange={onChange}
      >
        {(item, index) => (
          <ListRow
            key={item.key}
            {...props}
            item={item}
            index={index}
            name={nameOf(item)}
            step={
              items.slice(0, index + 1).filter(({ kind }) => kind === "step").length +
              (untitledStart ? 1 : 0)
            }
            original={original}
            expanded={item.key === open}
          />
        )}
      </SortableList>
    </>
  );
}

interface AddToStepProps {
  controls: readonly Control[];
  name: string;
  onAdd: (control: Control) => void;
}

function AddToStep({ controls, name, onAdd }: AddToStepProps) {
  const { t } = useTranslation();
  return (
    <AddMenu
      align="end"
      controls={controls}
      onAdd={onAdd}
      trigger={
        <IconButton label={t("forms.step.addQuestion", { step: name })}>
          <Plus aria-hidden />
        </IconButton>
      }
    />
  );
}

interface ListRowProps extends QuestionListProps {
  item: Row;
  index: number;
  name: string;
  step: number;
  original: string;
  expanded: boolean;
}

function ListRow({
  form,
  items,
  item,
  index,
  name,
  step,
  language,
  original,
  problems,
  expanded,
  onOpen,
  onChange,
  onAdd,
  onStartStep,
  onRemove,
  readOnly,
}: ListRowProps) {
  const { t } = useTranslation();
  const { key } = item;
  const translating = language !== original;
  const found = problems.get(key) ?? [];
  const failed = !readOnly && found.length > 0;
  const locked = item.kind === "question" && isLocked(form, items, item);

  function change(next: Row) {
    onChange(items.with(index, next));
  }

  function fields() {
    if (translating) {
      return (
        <TranslationFields row={item} original={original} language={language} onChange={change} />
      );
    }
    const footer = (
      <RowActions
        first={index === 0}
        last={index === items.length - 1}
        removeLabel={t(item.kind === "step" ? "forms.step.remove" : "forms.remove")}
        onMove={(offset) => onChange(arrayMove(items, index, index + offset))}
        onStartStep={
          item.kind === "question" &&
          form.features?.includes("steps") &&
          items[index - 1]?.kind !== "step"
            ? () => onStartStep(index)
            : undefined
        }
        onRemove={locked ? undefined : () => onRemove(item)}
      />
    );
    if (item.kind === "step") {
      return (
        <StepFields
          row={item}
          original={original}
          problems={found}
          onChange={change}
          footer={footer}
        />
      );
    }
    const others = items.filter(isQuestion).filter((other) => other !== item);
    return (
      <QuestionFields
        form={form}
        rows={items}
        index={index}
        row={item}
        live={form.questions.some(({ id }) => id === item.id)}
        locked={locked}
        takenIds={new Set([...others, ...form.questions].map(({ id }) => id))}
        problems={found}
        onChange={change}
        footer={footer}
      />
    );
  }

  const missing = translating ? untranslated(item, language, original) : 0;
  return (
    <SortableRow
      id={key}
      name={name}
      disabled={readOnly || translating}
      heading={item.kind === "step"}
      summary={
        <>
          {item.kind === "step" ? (
            <StepSummary
              position={step}
              name={name}
              titled={Boolean(item.title[original])}
              missing={missing}
            />
          ) : (
            <QuestionSummary
              form={form}
              items={items}
              index={index}
              row={item}
              name={name}
              language={language}
              original={original}
              locked={locked}
              missing={missing}
            />
          )}
          {failed && (
            <CircleAlert aria-label={t("forms.marked")} className="text-beak-ink size-4 shrink-0" />
          )}
        </>
      }
      action={
        item.kind === "step" && !readOnly && !translating ? (
          <AddToStep
            controls={form.controls}
            name={name}
            onAdd={(control) => onAdd(control, index)}
          />
        ) : undefined
      }
      panel={
        readOnly
          ? undefined
          : {
              id: `row-${key}`,
              expanded,
              onToggle: () => onOpen(expanded ? undefined : key),
              children: fields(),
            }
      }
    />
  );
}

/** The site's code needs this question exactly as it is, so only its words and place can change. */
function isLocked(form: FormSummary, items: readonly Row[], row: QuestionRow) {
  const id = row.id.trim();
  return (
    row.required &&
    requiredControl(form, id) === row.control &&
    !items.some((other) => other !== row && other.kind === "question" && other.id.trim() === id)
  );
}

function StepNumber({ position }: { position: number }) {
  return (
    <span
      aria-hidden
      className="bg-river grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium text-white tabular-nums"
    >
      {position}
    </span>
  );
}

interface StepSummaryProps {
  position: number;
  name: string;
  titled: boolean;
  missing: number;
}

function Untranslated({ count }: { count: number }) {
  const { t } = useTranslation();
  if (!count) return null;
  return <span className="text-beak-ink">{t("forms.translate.count", { count })}</span>;
}

function StepSummary({ position, name, titled, missing }: StepSummaryProps) {
  const { t } = useTranslation();
  return (
    <>
      <StepNumber position={position} />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 text-base font-semibold wrap-anywhere">
          <span className="sr-only">{t("forms.step.numbered", { position })} </span>
          <span className={titled ? undefined : "text-muted"}>{name}</span>
        </span>
        <Untranslated count={missing} />
      </span>
    </>
  );
}

interface QuestionSummaryProps {
  form: FormSummary;
  items: readonly Row[];
  index: number;
  row: QuestionRow;
  name: string;
  language: string;
  original: string;
  locked: boolean;
  missing: number;
}

function QuestionSummary({
  form,
  items,
  index,
  row,
  name,
  language,
  original,
  locked,
  missing,
}: QuestionSummaryProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const Icon = controlIcons[row.control];
  const control = t(`forms.control.${row.control}`);
  const [question] = toQuestions([row], form);
  const limits = question && describeLimits(t, localizeQuestion(question, language), locale);
  return (
    <>
      <Icon aria-hidden className="text-muted size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span
          className={clsx(
            "block font-medium wrap-anywhere",
            !row.label[original]?.trim() && "text-muted",
          )}
        >
          {name}
        </span>
        <span className="text-muted mt-0.5 flex flex-wrap items-center gap-x-3">
          <span className="max-w-full truncate">
            {limits ? t("forms.summary", { control, limits }) : control}
          </span>
          {row.required && <span>{t("forms.requiredTag")}</span>}
          {locked && (
            <span className="flex items-center gap-1.5">
              <Lock aria-hidden className="size-3.5" />
              {t("forms.lockedTag")}
            </span>
          )}
          <Untranslated count={missing} />
        </span>
        {row.showWhen && (
          <ConditionSummary
            condition={row.showWhen}
            items={items}
            problem={conditionProblem(form, items, index, row)}
            language={language}
            original={original}
          />
        )}
      </span>
    </>
  );
}

interface ConditionSummaryProps {
  condition: Condition;
  items: readonly Row[];
  problem: ReturnType<typeof conditionProblem>;
  language: string;
  original: string;
}

/** Shows a broken condition at once, because moving or removing another question can cause it. */
function ConditionSummary({
  condition,
  items,
  problem,
  language,
  original,
}: ConditionSummaryProps) {
  const { t } = useTranslation();
  const parent = parentOf(condition, items);
  const choice = parent?.choices.find(({ key }) => key === condition.equals);
  const text =
    problem || !parent
      ? t(`forms.problem.${problem ?? "conditionLost"}`)
      : describeCondition(t, {
          question: shownText(parent.label, language, original) || t("forms.untitled"),
          answer: choice ? shownText(choice.label, language, original) : condition.equals,
        });
  return (
    <span
      className={clsx("mt-0.5 flex items-start gap-1.5", problem ? "text-beak-ink" : "text-muted")}
    >
      <CornerDownRight aria-hidden className="mt-0.75 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{text}</span>
    </span>
  );
}
